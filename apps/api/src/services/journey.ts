import { ApiError, cipherFor, forTenant, notFound, publicId, type App, type Tx } from "../core/app.js";
import { uuid } from "../core/crypto.js";
import type { DocumentReading, EngineOutcome } from "../adapters/engines.js";
import { agrees, checkDocument, normalizeReading, prefill, type DocumentDetails, type ReadField } from "../domain/document.js";
import { afterFailedTry, BACKGROUND_STEPS, BIOMETRIC_STEPS, currentUserStep, HANDED_OVER, isDone, readyToSubmit, STEPS_WITH_ALTERNATIVE, type StepStatus } from "../domain/workflow.js";
import type { CallSettings, IdentityDocument, RecordingSettings, Session, Step, Tenant } from "../gen/client.js";
import { callSettings, definitionOf, loadCase, lockCase, transition, type FullCase } from "./cases.js";
import { listensOutside, speechSettings } from "./declarations.js";
import { addEvidence, checkImage, dropObject, storeObject } from "./evidence.js";
import { recordingMissing, recordingOffer, recordingSettings } from "./recordings.js";
import { enginesFor } from "./providers.js";
import { audit, ENGINE, timeline } from "./records.js";
import { activateNext } from "./sessions.js";

/** The notice texts live in the web app under this version. Change both together. */
export const CONSENT_VERSION = "2026-12-25";

export interface UserContext {
  session: Session;
  tenant: Tenant;
}
const USER = { type: "user", id: null } as const;
const EVIDENCE_KIND: Record<string, string> = { DOCUMENT_FRONT: "DOCUMENT_FRONT", DOCUMENT_BACK: "DOCUMENT_BACK", PASSIVE_LIVENESS: "SELFIE" };

/**
 * Everything the user does goes through here. The case is locked, must be in progress, and
 * the step must be the current one: the browser cannot skip ahead or go back on its own.
 */
export async function onCurrentStep(app: App, user: UserContext, stepId: string, types: string[], work: (tx: Tx, c: FullCase, step: Step) => Promise<void>): Promise<void> {
  await forTenant(app, user.tenant.id, async (tx) => {
    const c = await lockCase(tx, user.session.caseId);
    const step = c.steps.find((s) => s.id === stepId);
    if (!step) throw notFound();
    if (c.status !== "IN_PROGRESS" || currentUserStep(c.steps)?.id !== stepId || !types.includes(step.type) || step.status === "CHECKING") {
      throw new ApiError(409, "STEP_NOT_ACTIVE", "This is not the current step.");
    }
    await work(tx, c, step);
    await advance(app, tx, user.tenant, c.id);
  });
}

export async function setStep(app: App, tx: Tx, user: UserContext, step: Step, status: StepStatus, code: string | null = null, attempts = step.attempts + 1): Promise<void> {
  await tx.step.update({ where: { id: step.id }, data: { status, code, attempts } });
  await tx.stepAttempt.create({ data: { id: uuid(), tenantId: user.tenant.id, stepId: step.id, sessionId: user.session.id, outcome: status, code, createdAt: app.now() } });
  await timeline(app, tx, user.tenant.id, step.caseId, "step.finished", USER, { step: step.type, status, code });
}

export async function advance(app: App, tx: Tx, tenant: Tenant, caseId: string): Promise<void> {
  const c = await loadCase(tx, caseId);
  if (!readyToSubmit(c.steps)) return activateNext(tx, c.steps);
  await transition(app, tx, tenant, c, "SUBMITTED", ENGINE, { submittedAt: app.now() });
  await tx.job.create({ data: { id: uuid(), tenantId: tenant.id, caseId, kind: "PROCESS_CASE", nextAttemptAt: app.now(), createdAt: app.now() } });
}

export async function welcome(app: App, user: UserContext, stepId: string, consents: { privacy: boolean; biometric: boolean }, language: string): Promise<void> {
  if (!consents.privacy) throw new ApiError(400, "CONSENT_REQUIRED", "The privacy notice has to be accepted to continue here.");
  await onCurrentStep(app, user, stepId, ["WELCOME"], async (tx, c, step) => {
    for (const [kind, accepted] of [["PRIVACY", consents.privacy], ["BIOMETRIC", consents.biometric]] as const) {
      await tx.consent.create({ data: { id: uuid(), tenantId: user.tenant.id, caseId: c.id, kind, textVersion: CONSENT_VERSION, language, accepted, createdAt: app.now() } });
    }
    await audit(app, tx, { tenantId: user.tenant.id, actor: USER, action: "consent.record", targetType: "case", targetId: publicId("case", c.id), caseId: c.id, data: { version: CONSENT_VERSION, biometric: consents.biometric } });
    if (!consents.biometric) {
      // A free choice needs a real alternative: a person handles these steps. They are not passed and not skipped.
      for (const s of c.steps.filter((x) => (BIOMETRIC_STEPS as string[]).includes(x.type))) await setStep(app, tx, user, s, "NEEDS_REVIEW", "BIOMETRIC_DECLINED", s.attempts);
    }
    await setStep(app, tx, user, step, "PASSED");
  });
}

export async function deviceCheck(app: App, user: UserContext, stepId: string, camera: boolean): Promise<void> {
  await onCurrentStep(app, user, stepId, ["DEVICE_CHECK"], async (tx, _c, step) => {
    // The browser's own report, so it only helps the user. No decision may rest on it.
    if (!camera) throw new ApiError(409, "CAMERA_REQUIRED", "The camera has to work before the next step.");
    await setStep(app, tx, user, step, "PASSED");
  });
}

export async function selectDocument(app: App, user: UserContext, stepId: string, input: { country: string; type: string }): Promise<void> {
  await onCurrentStep(app, user, stepId, ["DOCUMENT_SELECTION"], async (tx, c, step) => {
    const rule = definitionOf(c).documents.find((d) => d.type === input.type);
    if (!rule) throw new ApiError(400, "VALIDATION_FAILED", "This document type is not accepted.");
    await tx.identityDocument.updateMany({ where: { caseId: c.id, supersededAt: null }, data: { supersededAt: app.now() } });
    await tx.identityDocument.create({ data: { id: uuid(), tenantId: user.tenant.id, caseId: c.id, country: input.country, type: input.type, createdAt: app.now() } });
    const back = c.steps.find((s) => s.type === "DOCUMENT_BACK");
    if (back) await tx.step.update({ where: { id: back.id }, data: { status: rule.back ? "PENDING" : "NOT_APPLICABLE", code: null } });
    await setStep(app, tx, user, step, "PASSED");
  });
}

/** Keeps what the engine said, word for word. Only the reviewers see it. */
export async function recordResult(app: App, tx: Tx, tenantId: string, caseId: string, stepType: string, subject: string | null, evidenceIds: string[], outcome: EngineOutcome): Promise<void> {
  const { quality, problem, ...result } = outcome;
  await tx.engineResult.create({
    data: { id: uuid(), tenantId, caseId, stepType, subject, evidenceIds, ...result, codes: problem ? [...new Set([...result.codes, problem])] : result.codes, ...(quality ? { quality } : {}), createdAt: app.now() },
  });
}
/** Null when the engine cannot be reached, even at the second try. The user goes on, and a person looks. */
export async function orNull<T>(app: App, what: string, work: Promise<T>): Promise<T | null> {
  try {
    return await work;
  } catch (err) {
    app.log.error({ what, error: (err as { code?: string }).code ?? (err as Error).name }, "engine failed");
    return null;
  }
}

/** Returns what to change when the picture is not usable yet. A rejected picture is not stored. */
export async function submitImage(app: App, user: UserContext, stepId: string, data: Buffer): Promise<{ accepted: boolean; problem: string | null }> {
  const { before, doc } = await forTenant(app, user.tenant.id, async (tx) => ({
    before: await loadCase(tx, user.session.caseId), doc: await tx.identityDocument.findFirst({ where: { caseId: user.session.caseId, supersededAt: null } }),
  }));
  const target = before.steps.find((s) => s.id === stepId);
  const kind = target && EVIDENCE_KIND[target.type];
  if (!kind || before.status !== "IN_PROGRESS" || currentUserStep(before.steps)?.id !== stepId) throw new ApiError(409, "STEP_NOT_ACTIVE", "This is not the current step.");

  const { contentType, problem: seen } = await checkImage(data);
  const examined = seen ? undefined : await orNull(app, target.type, examine(app, user.tenant.id, target.type, data, doc));
  const problem = seen ?? examined?.outcome.problem ?? null;
  const usable = !problem || afterFailedTry(target.attempts + 1, target.maxAttempts) === "NEEDS_REVIEW";
  const stored = usable ? await storeObject(app, user.tenant, before.id, kind, data) : null;
  try {
    await onCurrentStep(app, user, stepId, [target.type], async (tx, c, step) => {
      if (!stored) return setStep(app, tx, user, step, "RETRY", problem);
      await addEvidence(app, tx, user.tenant, step, kind, contentType, stored);
      const outcome = examined?.outcome;
      if (outcome && (outcome.engine !== "none" || step.type === "PASSIVE_LIVENESS")) await recordResult(app, tx, user.tenant.id, c.id, step.type, kind, [stored.id], outcome);
      if (examined) await keepReading(app, tx, user.tenant, c.id, stored.id, examined.fields);
      if (step.type === "PASSIVE_LIVENESS") {
        const code = problem ?? (!outcome ? "TECHNICAL_ERROR" : outcome.verdict === "PASS" ? null : outcome.codes[0] ?? outcome.verdict);
        return setStep(app, tx, user, step, code ? "NEEDS_REVIEW" : "PASSED", code);
      }
      // A clear picture shows that a document was photographed. Whether it is genuine is for a person to say.
      const code = problem ?? outcome?.codes[0] ?? null;
      return setStep(app, tx, user, step, code ? "NEEDS_REVIEW" : "PASSED", code);
    });
  } catch (err) {
    await dropObject(app, stored);
    throw err;
  }
  return { accepted: usable, problem: usable ? null : problem };
}

async function examine(app: App, tenantId: string, stepType: string, data: Buffer, doc: IdentityDocument | null): Promise<DocumentReading> {
  const engines = await enginesFor(app, tenantId);
  if (stepType === "PASSIVE_LIVENESS") return { outcome: await engines.genuineness.genuine(data), fields: [] };
  return engines.documents.read(data, { country: doc?.country ?? "", kind: doc?.type ?? "", side: stepType === "DOCUMENT_BACK" ? "back" : "front" }, app.now());
}

async function keepReading(app: App, tx: Tx, tenant: Tenant, caseId: string, evidenceId: string, fields: ReadField[]): Promise<void> {
  const doc = await tx.identityDocument.findFirst({ where: { caseId, supersededAt: null } });
  if (!doc || !fields.length) return;
  const cipher = cipherFor(app, tenant);
  for (const f of normalizeReading(fields)) {
    const id = uuid();
    await tx.documentField.create({
      data: {
        id, tenantId: tenant.id, documentId: doc.id, name: f.name, source: f.source, calendar: f.calendar, confidence: f.confidence, evidenceId,
        originalEnc: cipher.text(f.value, `field:${id}:original`), normalizedEnc: cipher.text(f.normalized, `field:${id}:normalized`), createdAt: app.now(),
      },
    });
  }
}

/** What was read from the pictures that count now. */
async function readingOf(app: App, tx: Tx, tenant: Tenant, documentId: string): Promise<(ReadField & { normalized: string })[]> {
  const rows = await tx.documentField.findMany({ where: { documentId, evidence: { supersededAt: null, deletedAt: null } }, orderBy: { createdAt: "asc" } });
  const cipher = cipherFor(app, tenant);
  return rows.map((f) => ({
    name: f.name, value: cipher.readText(f.originalEnc, `field:${f.id}:original`), normalized: cipher.readText(f.normalizedEnc, `field:${f.id}:normalized`),
    calendar: f.calendar as ReadField["calendar"], source: f.source as ReadField["source"], confidence: f.confidence ?? 0,
  }));
}

/** The name as the user confirmed it, or null before that. */
export async function confirmedName(app: App, tx: Tx, tenant: Tenant, caseId: string): Promise<string | null> {
  const field = await tx.documentField.findFirst({ where: { document: { caseId, supersededAt: null }, name: "full_name", source: "USER" }, orderBy: { createdAt: "desc" } });
  return field && cipherFor(app, tenant).readText(field.normalizedEnc, `field:${field.id}:normalized`);
}

/** The details that the declaration's sentence and the comparison rest on. Without these a person has to read the document. */
const COMPARED = ["full_name", "date_of_birth", "document_number"];

export async function submitDetails(app: App, user: UserContext, stepId: string, details: DocumentDetails): Promise<void> {
  await onCurrentStep(app, user, stepId, ["DOCUMENT_ANALYSIS"], async (tx, c, step) => {
    const doc = await tx.identityDocument.findFirst({ where: { caseId: c.id, supersededAt: null } });
    if (!doc) throw new ApiError(409, "STEP_NOT_ACTIVE", "Choose a document first.");
    const fields = checkDocument(details, doc, user.tenant.minimumAge, app.now());
    const badDates = fields.filter((f) => f.check === "DATE_INVALID");
    if (badDates.length) throw new ApiError(400, "DATE_INVALID", "A date does not exist.", badDates.map((f) => ({ field: f.name })));
    // One chance to correct a mistyped number. The second time it goes to the reviewer as it is.
    if (step.attempts === 0 && fields.some((f) => f.check === "CHECK_DIGIT_INVALID")) return setStep(app, tx, user, step, "RETRY", "CHECK_DIGIT_INVALID");

    const read = await readingOf(app, tx, user.tenant, doc.id);
    const agreed = fields.map((f) => agrees(f.name, f.normalized, read));
    fields.forEach((f, i) => { if (agreed[i] === false) f.check ??= "MISMATCH_WITH_DOCUMENT"; });

    const nameBefore = await confirmedName(app, tx, user.tenant, c.id);
    let documentId = doc.id;
    if (nameBefore !== null) {
      // Earlier answers stay on record beside the new ones. What was read belongs to the pictures and moves along.
      await tx.identityDocument.update({ where: { id: doc.id }, data: { supersededAt: app.now() } });
      documentId = uuid();
      await tx.identityDocument.create({ data: { id: documentId, tenantId: user.tenant.id, caseId: c.id, country: doc.country, type: doc.type, createdAt: app.now() } });
      await tx.documentField.updateMany({ where: { documentId: doc.id, source: { not: "USER" } }, data: { documentId } });
      const name = fields.find((f) => f.name === "full_name")!.normalized;
      const spoken = c.steps.find((s) => s.type === "VIDEO_DECLARATION");
      // Someone declared this under another name.
      if (name !== nameBefore && spoken && ["PASSED", "NEEDS_REVIEW"].includes(spoken.status) && !HANDED_OVER.includes(spoken.code ?? "")) await tx.step.update({ where: { id: spoken.id }, data: { status: "PENDING", attempts: 0, code: null } });
    }
    const cipher = cipherFor(app, user.tenant);
    for (const f of fields) {
      const id = uuid();
      await tx.documentField.create({
        data: {
          id, tenantId: user.tenant.id, documentId, name: f.name, source: "USER", checkCode: f.check,
          originalEnc: cipher.text(f.original, `field:${id}:original`), normalizedEnc: cipher.text(f.normalized, `field:${id}:normalized`), createdAt: app.now(),
        },
      });
    }
    const confirmed = COMPARED.every((name) => agreed[fields.findIndex((f) => f.name === name)] === true);
    const code = fields.find((f) => f.check)?.check ?? (confirmed ? null : read.length ? "NOT_FULLY_READ" : "NOT_READ");
    await setStep(app, tx, user, step, code ? "NEEDS_REVIEW" : "PASSED", code);
  });
}

/** The user cannot or does not want to do this step. A person arranges another way, and nothing counts against the user. */
export async function chooseAlternative(app: App, user: UserContext, stepId: string): Promise<void> {
  await onCurrentStep(app, user, stepId, STEPS_WITH_ALTERNATIVE, async (tx, c, step) => {
    await tx.supportRequest.create({ data: { id: uuid(), tenantId: user.tenant.id, caseId: c.id, kind: "HUMAN_ALTERNATIVE", createdAt: app.now() } });
    await timeline(app, tx, user.tenant.id, c.id, "support.requested", USER);
    await setStep(app, tx, user, step, "NEEDS_REVIEW", "HUMAN_ALTERNATIVE", step.attempts);
  });
}

export async function requestSupport(app: App, user: UserContext, kind: string): Promise<void> {
  await forTenant(app, user.tenant.id, async (tx) => {
    await tx.supportRequest.create({ data: { id: uuid(), tenantId: user.tenant.id, caseId: user.session.caseId, kind, createdAt: app.now() } });
    // The kind stays out of the shared timeline: someone may be asking for help with being pressured.
    await timeline(app, tx, user.tenant.id, user.session.caseId, "support.requested", USER);
  });
}

/** A call is offered only after the first step: no microphone before the privacy notice has been accepted. */
export function callAvailable(app: App, settings: CallSettings, recording: RecordingSettings, c: FullCase): boolean {
  return app.rooms !== null && !recordingMissing(app, recording, c) && c.callMode !== "guided" && settings.modes.includes(c.callMode) && c.status === "IN_PROGRESS"
    && c.steps.some((s) => s.type === "WELCOME" && isDone(s.status)) && currentUserStep(c.steps) !== undefined;
}
/** Whether the officer can have a face in this case, and who may switch it. */
export function videoOffer(app: App, settings: CallSettings, c: Pick<FullCase, "callMode">): { from_start: boolean; optional: boolean; weak_network_seconds: number } | null {
  if (!app.config.faces || (c.callMode !== "video" && c.callMode !== "hybrid")) return null;
  const optional = c.callMode === "hybrid";
  return { from_start: !optional || settings.hybridStartsWithVideo, optional, weak_network_seconds: settings.weakNetworkSeconds };
}

/** Enough for people to recognise their own account, and to notice when it is someone else's. */
export function accountHint(externalId: string, email: string | null): string {
  if (!email) return externalId.length > 4 ? `•••${externalId.slice(-4)}` : externalId;
  const at = email.lastIndexOf("@");
  return `${email.slice(0, Math.min(2, at))}•••${email.slice(at)}`;
}

/** What the browser needs to draw the current screen, and nothing that would help a fraudster. */
export async function myVerification(app: App, user: UserContext): Promise<object> {
  return forTenant(app, user.tenant.id, async (tx) => {
    const c = await loadCase(tx, user.session.caseId);
    const doc = await tx.identityDocument.findFirst({ where: { caseId: c.id, supersededAt: null } });
    const settings = await callSettings(tx, user.tenant.id);
    const recording = await recordingSettings(tx, user.tenant.id);
    const current = c.status === "IN_PROGRESS" ? currentUserStep(c.steps) : undefined;
    const visible = c.steps.filter((s) => !(BACKGROUND_STEPS as string[]).includes(s.type) && s.status !== "NOT_APPLICABLE");
    return {
      case_id: publicId("case", c.id),
      status: c.status,
      language: c.language,
      due_at: c.dueAt?.toISOString() ?? null,
      account: accountHint(c.externalUser.externalId, c.externalUser.emailEnc ? cipherFor(app, user.tenant).readText(c.externalUser.emailEnc, `user:${c.externalUserId}:email`) : null),
      platform: { name: user.tenant.name, support_url: user.tenant.supportUrl, return_url: user.session.returnUrl, login_url: user.tenant.loginUrl },
      call_available: callAvailable(app, settings, recording, c),
      call_video: videoOffer(app, settings, c),
      call_recording: recordingOffer(app, recording, c),
      consent_version: CONSENT_VERSION,
      retention_days: { face: user.tenant.selfieRetentionDays, documents: user.tenant.evidenceRetentionDays },
      documents: definitionOf(c).documents,
      document: doc ? { country: doc.country, type: doc.type } : null,
      // Only while the form is open. The user compares it with the document and corrects it.
      reading: doc && current?.type === "DOCUMENT_ANALYSIS" ? prefill(await readingOf(app, tx, user.tenant, doc.id)) : null,
      declaration: current?.type === "VIDEO_DECLARATION" ? { outside: listensOutside(app, await speechSettings(tx, user.tenant.id)) } : null,
      // Only finished or not finished. That a step needs review is never shown to the user.
      steps: visible.map((s) => ({ id: publicId("step", s.id), type: s.type, done: ["PASSED", "NEEDS_REVIEW"].includes(s.status) })),
      current_step: current
        ? { id: publicId("step", current.id), type: current.type, checking: current.status === "CHECKING", problem: current.code, alternative: (STEPS_WITH_ALTERNATIVE as string[]).includes(current.type), attempts_left: Math.max(0, current.maxAttempts - current.attempts) }
        : null,
    };
  });
}
