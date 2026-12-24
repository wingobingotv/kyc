import { ApiError, asPlatform, forTenant, publicId, type App, type Tx } from "../core/app.js";
import { newToken, sha256, uuid } from "../core/crypto.js";
import { explain, guide, type OfficerTool, type Topic } from "../domain/officer.js";
import { currentUserStep, isDone } from "../domain/workflow.js";
import type { Call, Session, Tenant } from "../gen/client.js";
import { definitionOf, loadCase, lockCase } from "./cases.js";
import { callAvailable, CONSENT_VERSION, requestSupport, type UserContext } from "./journey.js";
import { audit, ENGINE, timeline, type Actor } from "./records.js";

export const CALL_MS = 20 * 60_000;
/** Enough for a bad connection, and a limit on what one case can cost. */
const CALLS_PER_DAY = 10;
const OPEN = ["STARTING", "ACTIVE"] as const;
const OFFICER: Actor = { type: "officer", id: null };
export const END_REASONS = ["USER", "USER_LEFT", "OFFICER", "CASE_FINISHED", "TIME_LIMIT", "PROVIDER_FAILURE"] as const;
export type EndReason = (typeof END_REASONS)[number];

export interface OfficerContext {
  call: Call;
  session: Session;
  tenant: Tenant;
}
const roomOf = (call: Pick<Call, "id">): string => publicId("call", call.id);
const unavailable = (status: number): ApiError => new ApiError(status, "CALL_UNAVAILABLE", "A call is not possible now. Continue on the screen.");

/** Closing a room that is already gone is not a problem, and a media server that is down must not stop our own work. */
async function closeRooms(app: App, calls: Pick<Call, "id">[]): Promise<void> {
  for (const call of calls) await app.rooms?.close(roomOf(call)).catch(() => app.log.warn({ call: call.id }, "room not closed"));
}

async function finish(app: App, tx: Tx, call: Call, status: "ENDED" | "FAILED", reason: string, actor: Actor): Promise<boolean> {
  const { count } = await tx.call.updateMany({ where: { id: call.id, status: { in: [...OPEN] } }, data: { status, endReason: reason, endedAt: app.now() } });
  if (count) await timeline(app, tx, call.tenantId, call.caseId, "call.ended", actor, { reason });
  return count === 1;
}

export async function startCall(app: App, user: UserContext, language: string): Promise<{ url: string; token: string }> {
  const { token: secret, hash } = newToken();
  const { call, replaced } = await forTenant(app, user.tenant.id, async (tx) => {
    const c = await lockCase(tx, user.session.caseId);
    if (!callAvailable(app, user.tenant, c)) throw unavailable(409);
    const today = await tx.call.count({ where: { caseId: c.id, createdAt: { gt: new Date(app.now().getTime() - 24 * 60 * 60_000) } } });
    if (today >= CALLS_PER_DAY) throw new ApiError(409, "CALL_LIMIT", "No more calls are possible today. Continue on the screen.");
    const open = await tx.call.findMany({ where: { caseId: c.id, status: { in: [...OPEN] } } });
    for (const old of open) await finish(app, tx, old, "ENDED", "REPLACED", ENGINE);
    // Speech goes to an outside provider, so it has its own consent, given with the button that starts the call.
    await tx.consent.create({ data: { id: uuid(), tenantId: user.tenant.id, caseId: c.id, kind: "VOICE_CALL", textVersion: CONSENT_VERSION, language, accepted: true, createdAt: app.now() } });
    const created = await tx.call.create({
      data: { id: uuid(), tenantId: user.tenant.id, caseId: c.id, sessionId: user.session.id, language, tokenHash: new Uint8Array(hash), expiresAt: new Date(app.now().getTime() + CALL_MS), createdAt: app.now() },
    });
    await timeline(app, tx, user.tenant.id, c.id, "call.started", { type: "user", id: null });
    await audit(app, tx, { tenantId: user.tenant.id, actor: { type: "user", id: null }, action: "call.start", targetType: "call", targetId: roomOf(created), caseId: c.id, data: { consent: CONSENT_VERSION } });
    return { call: created, replaced: open };
  });
  await closeRooms(app, replaced);
  try {
    await app.rooms!.open(roomOf(call), JSON.stringify({ token: secret }));
    return { url: app.rooms!.publicUrl, token: await app.rooms!.userToken(roomOf(call)) };
  } catch (err) {
    app.log.error({ call: call.id, error: err instanceof Error ? err.name : "Error" }, "call not started");
    await forTenant(app, user.tenant.id, (tx) => finish(app, tx, call, "FAILED", "PROVIDER_FAILURE", ENGINE));
    throw unavailable(503);
  }
}

export async function hangUp(app: App, user: UserContext): Promise<void> {
  const ended = await forTenant(app, user.tenant.id, async (tx) => {
    const open = await tx.call.findMany({ where: { sessionId: user.session.id, status: { in: [...OPEN] } } });
    for (const call of open) await finish(app, tx, call, "ENDED", "USER", { type: "user", id: null });
    return open;
  });
  await closeRooms(app, ended);
}

/** The officer's credential dies with the call and with the user's session, whichever ends first. */
export async function findOfficer(app: App, token: string): Promise<OfficerContext | null> {
  const row = await asPlatform(app, (tx) => tx.call.findUnique({
    where: { tokenHash: new Uint8Array(sha256(token)) }, include: { session: true, case: { include: { externalUser: { include: { tenant: true } } } } },
  }));
  if (!row || !(OPEN as readonly string[]).includes(row.status) || row.expiresAt <= app.now()) return null;
  if (row.session.status !== "ACTIVE" || row.session.expiresAt <= app.now()) return null;
  return { call: row, session: row.session, tenant: row.case.externalUser.tenant };
}

interface Situation {
  open: boolean;
  step: { type: string; instruction: string; problem: string | null; attempts_left: number } | null;
  steps_left: number;
}
/** No name, number, picture, score or reason for a review: the language model cannot repeat what it never had. */
async function situation(tx: Tx, caseId: string): Promise<Situation> {
  const c = await loadCase(tx, caseId);
  const step = c.status === "IN_PROGRESS" ? currentUserStep(c.steps) : undefined;
  return {
    open: Boolean(step),
    step: step ? { type: step.type, ...guide(step.type, step.code), attempts_left: Math.max(0, step.maxAttempts - step.attempts) } : null,
    steps_left: step ? c.steps.filter((s) => !isDone(s.status) && !["FACE_MATCHING", "EVIDENCE_VALIDATION"].includes(s.type)).length : 0,
  };
}

/** Asked every second or two during a call. The screen is the user's, so this is how the officer sees what happened there. */
export async function officerView(app: App, { call, tenant }: OfficerContext): Promise<object> {
  const now = await forTenant(app, tenant.id, (tx) => situation(tx, call.caseId));
  return { language: call.language, platform: tenant.name, ends_at: call.expiresAt.toISOString(), ...now };
}

export async function officerJoined(app: App, { call, tenant }: OfficerContext): Promise<void> {
  await forTenant(app, tenant.id, (tx) => tx.call.updateMany({ where: { id: call.id, status: "STARTING" }, data: { status: "ACTIVE", startedAt: app.now() } }));
}

export async function officerLeft(app: App, { call, tenant }: OfficerContext, reason: EndReason): Promise<void> {
  await forTenant(app, tenant.id, (tx) => finish(app, tx, call, reason === "PROVIDER_FAILURE" ? "FAILED" : "ENDED", reason, OFFICER));
  await closeRooms(app, [call]);
}

export interface ToolCall {
  tool: OfficerTool;
  topic?: Topic;
  kind?: string;
}
/** Every use is audited, also one that changed nothing. */
export async function useTool(app: App, officer: OfficerContext, input: ToolCall): Promise<object> {
  const { call, session, tenant } = officer;
  const run = async (): Promise<object> => {
    switch (input.tool) {
      case "get_current_step":
        return forTenant(app, tenant.id, (tx) => situation(tx, call.caseId));
      case "explain": {
        const c = await forTenant(app, tenant.id, (tx) => loadCase(tx, call.caseId));
        return { text: explain(input.topic!, { platform: tenant.name, documents: definitionOf(c).documents.map((d) => d.type), documentDays: tenant.evidenceRetentionDays, faceDays: tenant.selfieRetentionDays }) };
      }
      case "request_human_support": {
        // Someone may repeat the wish several times in one conversation. One open request says it all.
        const waiting = await forTenant(app, tenant.id, (tx) => tx.supportRequest.count({ where: { caseId: call.caseId, kind: input.kind!, handledAt: null } }));
        if (!waiting) await requestSupport(app, { session, tenant }, input.kind!);
        return { requested: true };
      }
      case "end_call":
        // The officer says goodbye first and then closes the call itself.
        return { ok: true };
    }
  };
  const result = await run();
  await forTenant(app, tenant.id, (tx) => audit(app, tx, {
    tenantId: tenant.id, actor: OFFICER, action: "officer.tool", targetType: "call", targetId: roomOf(call), caseId: call.caseId,
    // Not the kind of support: "I am being pressured" must not show in a list that many people read.
    data: { tool: input.tool, ...(input.topic ? { topic: input.topic } : {}) },
  }));
  return result;
}

/** For the worker: calls whose officer died without saying so, or whose user's session or case was closed. */
export async function endStaleCalls(app: App): Promise<number> {
  const stale = await asPlatform(app, (tx) => tx.call.findMany({
    where: { status: { in: [...OPEN] }, OR: [{ expiresAt: { lte: app.now() } }, { session: { status: { not: "ACTIVE" } } }, { status: "STARTING", createdAt: { lte: new Date(app.now().getTime() - 2 * 60_000) } }] }, take: 100,
  }));
  for (const call of stale) {
    await forTenant(app, call.tenantId, (tx) => call.status === "STARTING" ? finish(app, tx, call, "FAILED", "PROVIDER_FAILURE", ENGINE) : finish(app, tx, call, "ENDED", call.expiresAt <= app.now() ? "TIME_LIMIT" : "SESSION_ENDED", ENGINE));
  }
  await closeRooms(app, stale);
  return stale.length;
}
