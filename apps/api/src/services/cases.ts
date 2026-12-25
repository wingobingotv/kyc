import { ApiError, cipherFor, notFound, publicId, type App, type Prisma, type Tx } from "../core/app.js";
import { uuid } from "../core/crypto.js";
import {
  canTransition, currentUserStep, EVENT_FOR_STATUS, HANDED_OVER, OPEN_STATUSES, readyToApprove, REPEATABLE_STEPS, stepsToReopen, USER_STATUSES,
  type CaseStatus, type StepType, type WorkflowDefinition,
} from "../domain/workflow.js";
import type { CallSettings, Case, CasePriority, ExternalUser, Step, Tenant, WorkflowVersion } from "../gen/client.js";
import { PERSON_KINDS } from "./evidence.js";
import { queueNotification } from "./notifications.js";
import { audit, timeline, type Actor } from "./records.js";

export type FullCase = Case & { steps: Step[]; externalUser: ExternalUser; workflowVersion: WorkflowVersion };
const FULL = { steps: { orderBy: { position: "asc" } }, externalUser: true, workflowVersion: true } satisfies Prisma.CaseInclude;

export const definitionOf = (c: { workflowVersion: WorkflowVersion }): WorkflowDefinition => c.workflowVersion.definition as unknown as WorkflowDefinition;

export async function loadCase(tx: Tx, id: string): Promise<FullCase> {
  const found = await tx.case.findUnique({ where: { id }, include: FULL });
  if (!found) throw notFound();
  return found;
}

/** Same as loadCase, but the case cannot change until the transaction ends. Used before every write. */
export async function lockCase(tx: Tx, id: string): Promise<FullCase> {
  await tx.$queryRaw`select id from cases where id = ${id}::uuid for update`;
  return loadCase(tx, id);
}

/**
 * The step the user is at, or nothing when it is not the user's turn. In a session the officer may have taken up a later
 * step first; that holds for as long as its interface is open, and only where the workflow's rules allow it.
 */
export async function stepNow(tx: Tx, c: FullCase): Promise<Step | undefined> {
  if (c.status !== "IN_PROGRESS") return undefined;
  const session = await tx.call.findFirst({ where: { caseId: c.id, status: { in: ["STARTING", "ACTIVE"] } }, orderBy: { createdAt: "desc" }, select: { panelStepId: true } });
  return currentUserStep(c.steps, session?.panelStepId ?? null);
}

/**
 * The only function that changes a case status. The status, its history, the audit entry
 * and the outgoing event are one transaction: either all of them exist or none do.
 */
export async function transition(
  app: App, tx: Tx, tenant: Tenant, current: FullCase, to: CaseStatus, actor: Actor, patch: Prisma.CaseUncheckedUpdateInput = {}, data: Prisma.InputJsonObject = {},
): Promise<FullCase> {
  if (!canTransition(current.status, to, actor.type)) {
    throw new ApiError(409, "INVALID_TRANSITION", `A case cannot go from ${current.status} to ${to}.`);
  }
  const changed = await tx.case.updateMany({
    where: { id: current.id, version: current.version },
    data: { ...patch, status: to, version: { increment: 1 }, updatedAt: app.now() },
  });
  if (changed.count !== 1) throw new ApiError(409, "VERSION_CONFLICT", "The case has changed. Load it again.");
  const next = await loadCase(tx, current.id);
  await timeline(app, tx, tenant.id, next.id, EVENT_FOR_STATUS[to], actor, data);
  await audit(app, tx, {
    tenantId: tenant.id, actor, action: "case.status", targetType: "case", targetId: publicId("case", next.id), caseId: next.id, data: { from: current.status, to, ...data },
  });
  await publish(app, tx, tenant, next, EVENT_FOR_STATUS[to]);
  return next;
}

/** Queues an event for the platform. Every event tells the case's current status, so a receiver can always go by the last one. */
export async function publish(app: App, tx: Tx, tenant: Tenant, c: FullCase, type: string, extra: Record<string, string> = {}): Promise<void> {
  const id = uuid();
  const payload = {
    id: publicId("evt", id),
    type,
    version: 1,
    occurred_at: app.now().toISOString(),
    tenant: tenant.slug,
    data: { case_id: publicId("case", c.id), external_user_id: c.externalUser.externalId, status: c.status, case_version: c.version, ...extra },
  };
  await tx.outboxEvent.create({ data: { id, tenantId: tenant.id, caseId: c.id, type: payload.type, payload, createdAt: app.now() } });
  const endpoints = await tx.webhookEndpoint.findMany({ where: { disabledAt: null } });
  for (const endpoint of endpoints) {
    await tx.webhookDelivery.create({ data: { id: uuid(), tenantId: tenant.id, eventId: id, endpointId: endpoint.id, nextAttemptAt: app.now() } });
  }
}

export const callSettings = (tx: Tx, tenantId: string): Promise<CallSettings> => tx.callSettings.findUniqueOrThrow({ where: { tenantId } });
/** Without a provider for the face, video cases are refused. Ones that are open already continue by voice. */
export const callAllowed = (app: App, settings: CallSettings, mode: string): boolean => app.rooms !== null && settings.modes.includes(mode) && (mode === "voice" || mode === "chat" || app.config.faces);
/** The three ways to be with the assistant. A case asks for one of them, or for `hybrid`, which is voice or video. */
export const SESSION_MODES = ["chat", "voice", "video"] as const;
export type SessionMode = (typeof SESSION_MODES)[number];

export interface CreateCaseInput {
  external_user_id: string;
  reason_code: string;
  workflow_id: string;
  language: string;
  call_mode: string;
  record_calls: boolean;
  /** Left out: as the workflow says, and otherwise the platform's settings. */
  video_declaration?: boolean;
  required_steps?: string[];
  due_at?: Date;
  priority?: CasePriority;
  contact?: { email?: string };
  notification_policy?: { send_email?: boolean };
  external_account_policy?: { mandatory_verification?: boolean; redirect_after_login?: boolean; restriction_level?: string };
}

export async function createCase(app: App, tx: Tx, tenant: Tenant, input: CreateCaseInput, actor: Actor): Promise<{ created: boolean; case: FullCase }> {
  if (input.due_at && input.due_at <= app.now()) throw new ApiError(400, "VALIDATION_FAILED", "due_at is in the past.");
  if (input.call_mode !== "guided" && !callAllowed(app, await callSettings(tx, tenant.id), input.call_mode)) throw new ApiError(422, "WORKFLOW_UNSUPPORTED", `Call mode ${input.call_mode} is not available yet.`);
  const workflow = await tx.workflow.findUnique({
    where: { tenantId_key: { tenantId: tenant.id, key: input.workflow_id } }, include: { versions: { orderBy: { version: "desc" }, take: 1 } },
  });
  const version = workflow?.versions[0];
  if (!workflow || !version) throw new ApiError(422, "WORKFLOW_UNSUPPORTED", "Unknown workflow.");
  const definition = version.definition as unknown as WorkflowDefinition;
  const available = definition.steps.map((s) => s.type as string);
  const missing = (input.required_steps ?? []).filter((type) => !available.includes(type));
  // Refused, not ignored: a caller must never believe that a check runs when it does not.
  if (missing.length) throw new ApiError(422, "WORKFLOW_UNSUPPORTED", "The workflow does not have these steps.", missing.map((step) => ({ step })));

  const declares = available.includes("VIDEO_DECLARATION");
  if (input.video_declaration && !declares) throw new ApiError(422, "WORKFLOW_UNSUPPORTED", "The workflow has no video declaration.", [{ step: "VIDEO_DECLARATION" }]);
  const declaration = input.video_declaration ?? workflow.declaration ?? (await tx.declarationSettings.findUniqueOrThrow({ where: { tenantId: tenant.id } })).required;

  const user = await tx.externalUser.upsert({
    where: { tenantId_externalId: { tenantId: tenant.id, externalId: input.external_user_id } },
    create: { id: uuid(), tenantId: tenant.id, externalId: input.external_user_id },
    update: {},
  });
  await tx.$queryRaw`select id from external_users where id = ${user.id}::uuid for update`;
  if (input.contact?.email) {
    await tx.externalUser.update({ where: { id: user.id }, data: { emailEnc: cipherFor(app, tenant).text(input.contact.email, `user:${user.id}:email`) } });
  }
  const open = await tx.case.findFirst({ where: { externalUserId: user.id, workflowKey: workflow.key, status: { in: OPEN_STATUSES } } });
  if (open) return { created: false, case: await loadCase(tx, open.id) };

  const id = uuid();
  const policy = input.external_account_policy ?? {};
  await tx.case.create({
    data: {
      id, tenantId: tenant.id, externalUserId: user.id, workflowVersionId: version.id, workflowKey: workflow.key,
      reasonCode: input.reason_code, language: input.language, callMode: input.call_mode, recordCalls: input.record_calls, dueAt: input.due_at ?? null,
      mandatory: policy.mandatory_verification ?? true, redirectAfterLogin: policy.redirect_after_login ?? true,
      restrictionLevel: policy.restriction_level ?? "NONE", priority: input.priority ?? "NORMAL", sendEmail: input.notification_policy?.send_email ?? true,
      createdAt: app.now(), updatedAt: app.now(),
      steps: { create: definition.steps.map((s, position) => ({ id: uuid(), type: s.type, position, maxAttempts: s.maxAttempts, ...(s.type === "VIDEO_DECLARATION" && !declaration ? { status: "NOT_APPLICABLE" as const } : {}) })) },
    },
  });
  const created = await loadCase(tx, id);
  await timeline(app, tx, tenant.id, id, EVENT_FOR_STATUS.REQUIRED, actor, { reason_code: input.reason_code });
  await audit(app, tx, { tenantId: tenant.id, actor, action: "case.create", targetType: "case", targetId: publicId("case", id), caseId: id, data: { reason_code: input.reason_code, workflow: workflow.key, workflow_version: version.version, ...(declares ? { video_declaration: declaration } : {}) } });
  await publish(app, tx, tenant, created, EVENT_FOR_STATUS.REQUIRED);
  if (created.sendEmail) await queueNotification(app, tx, created, "INVITATION", "first");
  return { created: true, case: created };
}

function expectVersion(c: FullCase, expected: number): void {
  if (c.version !== expected) throw new ApiError(409, "VERSION_CONFLICT", "The case has changed. Load it again.");
}

/** An escalated case is for a senior reviewer, also when someone still has the old page open. */
async function expectSenior(tx: Tx, c: FullCase, actor: Actor): Promise<void> {
  if (!c.escalatedAt) return;
  const admin = actor.id ? await tx.admin.findUnique({ where: { id: actor.id } }) : null;
  if (admin?.role !== "SENIOR_REVIEWER") throw new ApiError(409, "CASE_ESCALATED", "The case was escalated. A senior reviewer decides.");
}

/** Approve or reject. Reachable only with an administrator session; the state machine refuses every other actor as well. */
export async function decide(app: App, tx: Tx, tenant: Tenant, id: string, decision: "APPROVED" | "REJECTED", input: { expected_version: number; reason_code: string }, actor: Actor): Promise<FullCase> {
  const c = await lockCase(tx, id);
  if (c.status !== "UNDER_REVIEW") throw new ApiError(409, "CASE_NOT_REVIEWABLE", "The case is not under review.");
  expectVersion(c, input.expected_version);
  await expectSenior(tx, c, actor);
  if (decision === "APPROVED" && !readyToApprove(c.steps)) throw new ApiError(409, "CASE_INCOMPLETE", "A required step is not finished.");
  const next = await transition(app, tx, tenant, c, decision, actor, { decidedAt: app.now(), decidedById: actor.id, decisionReason: input.reason_code }, { reason_code: input.reason_code });
  await scheduleDeletion(app, tx, tenant, next);
  await queueNotification(app, tx, next, decision, String(next.version));
  return next;
}

/** An unfinished case has no decision to justify, so its files go soon. */
const ABANDONED_DAYS = 30;

/** Retention starts when the case ends. What shows the person is kept for less time than documents. */
export async function scheduleDeletion(app: App, tx: Tx, tenant: Tenant, c: FullCase): Promise<void> {
  const decided = c.status === "APPROVED" || c.status === "REJECTED";
  const after = (days: number): Date => new Date(app.now().getTime() + days * 86_400_000);
  await tx.evidence.updateMany({ where: { caseId: c.id, kind: { in: PERSON_KINDS }, deletedAt: null }, data: { deleteAfter: after(decided ? tenant.selfieRetentionDays : ABANDONED_DAYS) } });
  await tx.evidence.updateMany({ where: { caseId: c.id, kind: { notIn: PERSON_KINDS }, deletedAt: null }, data: { deleteAfter: after(decided ? tenant.evidenceRetentionDays : ABANDONED_DAYS) } });
  // Each recording keeps the time that its user was told.
  for (const r of await tx.recording.findMany({ where: { caseId: c.id, deletedAt: null } })) {
    await tx.recording.update({ where: { id: r.id }, data: { deleteAfter: after(decided ? r.retentionDays : Math.min(r.retentionDays, ABANDONED_DAYS)) } });
  }
}

export async function requestResubmission(
  app: App, tx: Tx, tenant: Tenant, id: string, input: { expected_version: number; steps: { type: string; reason_code: string }[] }, actor: Actor,
): Promise<FullCase> {
  const c = await lockCase(tx, id);
  if (c.status !== "UNDER_REVIEW") throw new ApiError(409, "CASE_NOT_REVIEWABLE", "The case is not under review.");
  expectVersion(c, input.expected_version);
  await expectSenior(tx, c, actor);
  const reasons = new Map(input.steps.map((s) => [s.type, s.reason_code]));
  const wrong = input.steps.filter((s) => {
    const step = c.steps.find((x) => x.type === s.type);
    // A reviewer can also ask for a declaration that this case did not need so far.
    return !step || !(REPEATABLE_STEPS as string[]).includes(s.type) || (step.status === "NOT_APPLICABLE" && s.type !== "VIDEO_DECLARATION") || HANDED_OVER.includes(step.code ?? "");
  });
  if (wrong.length) throw new ApiError(400, "VALIDATION_FAILED", "These steps cannot be repeated.", wrong.map((s) => ({ step: s.type })));

  const reopen = stepsToReopen(input.steps.map((s) => s.type as StepType));
  for (const step of c.steps) {
    if (!reopen.includes(step.type as StepType)) continue;
    // Someone who chose a person for this step is not asked for it again by a side door.
    if (HANDED_OVER.includes(step.code ?? "")) continue;
    // The document's type decides whether it has a back, so that step stays out unless the type is chosen again.
    if (step.status === "NOT_APPLICABLE" && !reasons.has(step.type) && !(step.type === "DOCUMENT_BACK" && reasons.has("DOCUMENT_SELECTION"))) continue;
    await tx.step.update({ where: { id: step.id }, data: { status: "PENDING", attempts: 0, code: reasons.get(step.type) ?? null } });
    // The old file is kept as history, and no longer counts.
    await tx.evidence.updateMany({ where: { stepId: step.id, supersededAt: null }, data: { supersededAt: app.now() } });
  }
  const next = await transition(app, tx, tenant, c, "RESUBMISSION_REQUIRED", actor, {}, { steps: [...reasons.keys()] });
  await queueNotification(app, tx, next, "RESUBMISSION", String(next.version));
  return next;
}

export async function cancelCase(app: App, tx: Tx, tenant: Tenant, id: string, input: { expected_version: number; reason_code: string }, actor: Actor): Promise<FullCase> {
  const c = await lockCase(tx, id);
  expectVersion(c, input.expected_version);
  const next = await transition(app, tx, tenant, c, "CANCELLED", actor, { decisionReason: input.reason_code }, { reason_code: input.reason_code });
  await closeAccess(app, tx, next.id);
  await scheduleDeletion(app, tx, tenant, next);
  return next;
}

/** A later deadline. An expired case opens again; its finished steps are kept. */
export async function extendCase(app: App, tx: Tx, tenant: Tenant, id: string, input: { expected_version: number; due_at: Date }, actor: Actor): Promise<FullCase> {
  const c = await lockCase(tx, id);
  expectVersion(c, input.expected_version);
  if (input.due_at <= app.now()) throw new ApiError(400, "VALIDATION_FAILED", "due_at is in the past.");
  if (c.status === "EXPIRED") {
    const other = await tx.case.findFirst({ where: { externalUserId: c.externalUserId, workflowKey: c.workflowKey, status: { in: OPEN_STATUSES } } });
    if (other) throw new ApiError(409, "CASE_ALREADY_OPEN", "The user already has another open case.");
    await tx.evidence.updateMany({ where: { caseId: c.id, deletedAt: null }, data: { deleteAfter: null } });
    await tx.recording.updateMany({ where: { caseId: c.id, deletedAt: null }, data: { deleteAfter: null } });
    // A video that was being checked when the time ran out is asked for again.
    await tx.step.updateMany({ where: { caseId: c.id, status: "CHECKING" }, data: { status: "PENDING" } });
    const next = await transition(app, tx, tenant, c, "INVITED", actor, { dueAt: input.due_at });
    if (next.sendEmail) await queueNotification(app, tx, next, "INVITATION", String(next.version));
    return next;
  }
  if (!USER_STATUSES.includes(c.status)) throw new ApiError(409, "INVALID_TRANSITION", "This case has no deadline to extend.");
  await tx.case.update({ where: { id: c.id }, data: { dueAt: input.due_at, version: { increment: 1 }, updatedAt: app.now() } });
  await audit(app, tx, { tenantId: tenant.id, actor, action: "case.extend", targetType: "case", targetId: publicId("case", c.id), caseId: c.id, data: { due_at: input.due_at.toISOString() } });
  return loadCase(tx, c.id);
}

/** Ends every way in: open sessions, unused grants and e-mail links. */
export async function closeAccess(app: App, tx: Tx, caseId: string): Promise<void> {
  await tx.session.updateMany({ where: { caseId, status: { in: ["CREATED", "ACTIVE", "DISCONNECTED"] } }, data: { status: "REVOKED" } });
  await tx.invitation.updateMany({ where: { caseId, revokedAt: null }, data: { revokedAt: app.now() } });
}

export const statusView = (c: Case): object => ({
  case_id: publicId("case", c.id), status: c.status, case_version: c.version, updated_at: c.updatedAt.toISOString(),
});

export function caseView(c: FullCase): object {
  return {
    ...statusView(c),
    external_user_id: c.externalUser.externalId,
    reason_code: c.reasonCode,
    workflow_id: c.workflowKey,
    workflow_version: c.workflowVersion.version,
    language: c.language,
    priority: c.priority,
    due_at: c.dueAt?.toISOString() ?? null,
    created_at: c.createdAt.toISOString(),
    steps: c.steps.map((s) => ({ id: publicId("step", s.id), type: s.type, status: s.status, attempts: s.attempts })),
  };
}
