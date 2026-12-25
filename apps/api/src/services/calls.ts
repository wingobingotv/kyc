import { ApiError, asPlatform, forTenant, type App, type Tx } from "../core/app.js";
import { newToken, sha256, uuid } from "../core/crypto.js";
import { explain, guide, type OfficerTool, type Topic } from "../domain/officer.js";
import { currentUserStep, isDone } from "../domain/workflow.js";
import type { Call, Recording, Session, Tenant } from "../gen/client.js";
import { callSettings, definitionOf, loadCase, lockCase, type SessionMode } from "./cases.js";
import { callOffer, CONSENT_VERSION, consentFor, requestSupport, roomOfCall, type UserContext } from "./journey.js";
import { sentenceToRead } from "./declarations.js";
import { officerFor, type OfficerVoice } from "./officers.js";
import { providerSettings, providerView } from "./providers.js";
import { followRecorders, recordingSettings, startRecorder } from "./recordings.js";
import { audit, ENGINE, timeline, type Actor } from "./records.js";

/** Enough for a bad connection and for changing between chat, voice and video, each of which is a call of its own. Still a limit on what one case can cost. */
const CALLS_PER_DAY = 30;
/** Each time the face is shown the provider starts a new session. */
const FACES_PER_CALL = 5;
const LATE_MS = 5 * 60_000;
const OPEN = ["STARTING", "ACTIVE"] as const;
const OFFICER: Actor = { type: "officer", id: null };
export const END_REASONS = ["USER", "USER_LEFT", "OFFICER", "CASE_FINISHED", "TIME_LIMIT", "PROVIDER_FAILURE"] as const;
export type EndReason = (typeof END_REASONS)[number];
/** Why the page takes the face away, and why the officer does. Someone who wants no face changes to a voice call. */
export const VIDEO_OFF = ["NETWORK", "PROVIDER_FAILURE"] as const;
export type VideoOff = (typeof VIDEO_OFF)[number];
export const FACE_ENDS = ["TIME_LIMIT", "PROVIDER_FAILURE"] as const;
export type FaceEnd = (typeof FACE_ENDS)[number];

export interface OfficerContext {
  call: Call;
  session: Session;
  tenant: Tenant;
}
const roomOf = roomOfCall;
const faceRoomOf = (call: Pick<Call, "id" | "faceNumber">): string => `${roomOf(call)}_face_${call.faceNumber}`;
const noVideo = (status: number): ApiError => new ApiError(status, "VIDEO_UNAVAILABLE", "The assistant cannot be shown now. The call goes on by voice.");
const unavailable = (status: number): ApiError => new ApiError(status, "CALL_UNAVAILABLE", "A call is not possible now. Continue on the screen.");

/** Closing a room that is already gone is not a problem, and a media server that is down must not stop our own work. */
async function closeRooms(app: App, calls: Pick<Call, "id" | "faceNumber">[]): Promise<void> {
  for (const call of calls) {
    await closeFaceRoom(app, call);
    await app.rooms?.close(roomOf(call)).catch(() => app.log.warn({ call: call.id }, "room not closed"));
  }
}
async function closeFaceRoom(app: App, call: Pick<Call, "id" | "faceNumber">): Promise<void> {
  // Often it is gone already, so this is no reason for a warning.
  if (call.faceNumber) await app.rooms?.close(faceRoomOf(call)).catch(() => undefined);
}
const faceSeconds = (app: App, call: Call): number => call.faceSeconds + (call.faceSince ? Math.ceil((app.now().getTime() - call.faceSince.getTime()) / 1000) : 0);

async function finish(app: App, tx: Tx, call: Call, status: "ENDED" | "FAILED", reason: string, actor: Actor): Promise<boolean> {
  const { count } = await tx.call.updateMany({ where: { id: call.id, status: { in: [...OPEN] } }, data: { status, endReason: reason, endedAt: app.now(), faceSince: null, faceSeconds: faceSeconds(app, call) } });
  if (count) await timeline(app, tx, call.tenantId, call.caseId, "call.ended", actor, { reason });
  return count === 1;
}

/**
 * `mode`: chat, voice or video, or null for what the platform asked for. A session that is still open ends: each mode is a session of its own.
 * `recording` is what the user agreed to have recorded, in the words of the offer they saw, or null when they did not agree.
 */
export async function startCall(app: App, user: UserContext, language: string, recording: string | null, mode: SessionMode | null = null): Promise<{ url: string; token: string; mode: SessionMode }> {
  const { token: secret, hash } = newToken();
  const { call, replaced, record } = await forTenant(app, user.tenant.id, async (tx) => {
    const c = await lockCase(tx, user.session.caseId);
    const settings = await callSettings(tx, user.tenant.id);
    const wanted = await recordingSettings(tx, user.tenant.id);
    const sessions = callOffer(app, settings, wanted, c);
    const chosen = sessions?.ready ? sessions.modes.find((m) => m.mode === (mode ?? sessions.start)) : undefined;
    if (!chosen) throw unavailable(409);
    const offer = chosen.recording;
    if (recording !== null && recording !== offer?.terms) throw new ApiError(409, "RECORDING_CHANGED", "What is recorded has changed. Show the user the new text and ask again.");
    if (recording === null && offer?.required) throw new ApiError(409, "RECORDING_REQUIRED", "This platform has no calls without a recording. Continue on the screen.");
    const today = await tx.call.count({ where: { caseId: c.id, createdAt: { gt: new Date(app.now().getTime() - 24 * 60 * 60_000) } } });
    if (today >= CALLS_PER_DAY) throw new ApiError(409, "CALL_LIMIT", "No more calls are possible today. Continue on the screen.");
    const open = await tx.call.findMany({ where: { caseId: c.id, status: { in: [...OPEN] } } });
    for (const old of open) await finish(app, tx, old, "ENDED", "REPLACED", ENGINE);
    // What is said or written goes to outside providers, so it has its own consent: given with the privacy notice, or with the press that chose this mode.
    await tx.consent.create({ data: { id: uuid(), tenantId: user.tenant.id, caseId: c.id, kind: consentFor(chosen.mode), textVersion: CONSENT_VERSION, language, accepted: true, createdAt: app.now() } });
    if (offer) await tx.consent.create({ data: { id: uuid(), tenantId: user.tenant.id, caseId: c.id, kind: "CALL_RECORDING", textVersion: `${CONSENT_VERSION}/${offer.terms}`, language, accepted: recording !== null, createdAt: app.now() } });
    // What the officer had opened stays open when the user only changes between chat, voice and video.
    const { panelStepId = null, panelDocument = null, panelCountry = null } = open.at(-1) ?? {};
    const created = await tx.call.create({
      data: { id: uuid(), tenantId: user.tenant.id, caseId: c.id, sessionId: user.session.id, panelStepId, panelDocument, panelCountry, officerId: (await officerFor(tx, language, c.workflowKey))?.id ?? null, language, mode: chosen.mode, tokenHash: new Uint8Array(hash), expiresAt: new Date(app.now().getTime() + settings.callMinutes * 60_000), createdAt: app.now() },
    });
    await timeline(app, tx, user.tenant.id, c.id, "call.started", { type: "user", id: null });
    await audit(app, tx, { tenantId: user.tenant.id, actor: { type: "user", id: null }, action: "call.start", targetType: "call", targetId: roomOf(created), caseId: c.id, data: { consent: CONSENT_VERSION, recording, mode: chosen.mode } });
    // Only now, in the same transaction as the consent. Without this row no recorder is ever started.
    const record = offer && recording !== null
      ? await tx.recording.create({ data: { id: uuid(), tenantId: user.tenant.id, caseId: c.id, callId: created.id, mode: offer.video ? "video" : "audio", required: offer.required, transcript: offer.transcript, quality: wanted.quality, retentionDays: offer.days, createdAt: app.now() } })
      : null;
    return { call: created, replaced: open, record };
  });
  await closeRooms(app, replaced);
  try {
    // `resumed`: the user changed the mode, or came back, while a session was open. The officer then does not introduce itself at length again.
    await app.rooms!.open(roomOf(call), JSON.stringify({ token: secret, resumed: replaced.length > 0 }));
    // Before the user can enter, so that the recording has the first word too.
    if (record && !(await startRecorder(app, record, "CALL", roomOf(call))) && record.required) throw new Error("Not recorded");
    return { url: app.rooms!.publicUrl, token: await app.rooms!.userToken(roomOf(call), call.mode === "chat"), mode: call.mode as SessionMode };
  } catch (err) {
    app.log.error({ call: call.id, error: err instanceof Error ? err.name : "Error" }, "call not started");
    await forTenant(app, user.tenant.id, (tx) => finish(app, tx, call, "FAILED", "PROVIDER_FAILURE", ENGINE));
    await closeRooms(app, [call]);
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

const recordingOf = (app: App, call: Call): Promise<Recording | null> => forTenant(app, call.tenantId, (tx) => tx.recording.findUnique({ where: { tenantId_callId: { tenantId: call.tenantId, callId: call.id } } }));

/** The user's own open call, locked, so that two presses cannot start two faces. */
async function openCall(tx: Tx, user: UserContext): Promise<Call | null> {
  await tx.$queryRaw`select id from calls where session_id = ${user.session.id}::uuid and status in ('STARTING', 'ACTIVE') for update`;
  return tx.call.findFirst({ where: { sessionId: user.session.id, status: { in: [...OPEN] } } });
}

/** Gives the officer of a video call its face, in a room beside the call. The call itself is not touched. */
export async function showFace(app: App, user: UserContext): Promise<{ url: string; token: string }> {
  const { before, call } = await forTenant(app, user.tenant.id, async (tx) => {
    const settings = await callSettings(tx, user.tenant.id);
    const open = await openCall(tx, user);
    if (!open || open.mode !== "video" || !app.config.faces) throw noVideo(409);
    if (open.faceNumber >= FACES_PER_CALL || faceSeconds(app, open) >= settings.videoMinutes * 60) throw new ApiError(409, "VIDEO_LIMIT", "The time with video is used up. The call goes on by voice.");
    const now = await tx.call.update({ where: { id: open.id }, data: { faceNumber: open.faceNumber + 1, faceSince: app.now(), faceSeconds: faceSeconds(app, open) } });
    await audit(app, tx, { tenantId: user.tenant.id, actor: { type: "user", id: null }, action: "call.video", targetType: "call", targetId: roomOf(open), caseId: open.caseId, data: { on: true } });
    return { before: open, call: now };
  });
  await closeFaceRoom(app, before);
  try {
    await app.rooms!.openFace(faceRoomOf(call));
    const record = await recordingOf(app, call);
    if (record && !(await startRecorder(app, record, "FACE", faceRoomOf(call))) && record.required) throw new Error("Not recorded");
    return { url: app.rooms!.publicUrl, token: await app.rooms!.faceToken(faceRoomOf(call), "user") };
  } catch (err) {
    app.log.error({ call: call.id, error: err instanceof Error ? err.name : "Error" }, "face not started");
    await dropFace(app, call, "PROVIDER_FAILURE");
    throw noVideo(503);
  }
}

/** The call goes on by voice, unless the platform does not want that. Without effect when a newer face is shown. */
async function dropFace(app: App, call: Call, reason: VideoOff | FaceEnd): Promise<void> {
  const over = await forTenant(app, call.tenantId, async (tx) => {
    const { count } = await tx.call.updateMany({ where: { id: call.id, faceNumber: call.faceNumber, faceSince: { not: null } }, data: { faceSince: null, faceSeconds: faceSeconds(app, call) } });
    if (!count) return false;
    await audit(app, tx, { tenantId: call.tenantId, actor: ENGINE, action: "call.video", targetType: "call", targetId: roomOf(call), caseId: call.caseId, data: { on: false, reason } });
    const failed = reason === "NETWORK" || reason === "PROVIDER_FAILURE";
    return failed && !(await callSettings(tx, call.tenantId)).fallbackToVoice && finish(app, tx, { ...call, faceSince: null, faceSeconds: faceSeconds(app, call) }, "ENDED", reason, ENGINE);
  });
  await (over ? closeRooms(app, [call]) : closeFaceRoom(app, call));
}

export async function hideFace(app: App, user: UserContext, reason: VideoOff): Promise<void> {
  const call = await forTenant(app, user.tenant.id, (tx) => openCall(tx, user));
  if (call) await dropFace(app, call, reason);
}

/** For the officer: its own ticket to watch, and the one it hands to the provider. */
export async function faceTickets(app: App, { call }: OfficerContext): Promise<object> {
  if (!call.faceSince) throw noVideo(409);
  const room = faceRoomOf(call);
  return { number: call.faceNumber, room, url: app.rooms!.publicUrl, officer_token: await app.rooms!.faceToken(room, "officer"), provider_token: await app.rooms!.faceToken(room, "face") };
}
export async function faceEnded(app: App, { call }: OfficerContext, number: number, reason: FaceEnd): Promise<void> {
  if (call.faceNumber === number) await dropFace(app, call, reason);
}

/** The officer's credential dies with the call and with the user's session, whichever ends first. */
export async function findOfficer(app: App, token: string, late = false): Promise<OfficerContext | null> {
  const row = await asPlatform(app, (tx) => tx.call.findUnique({
    where: { tokenHash: new Uint8Array(sha256(token)) }, include: { session: true, case: { include: { externalUser: { include: { tenant: true } } } } },
  }));
  if (!row) return null;
  // What a call used is counted when it is over. For that, and only that, the credential is good a little longer.
  if (late) return !row.endedAt || app.now().getTime() - row.endedAt.getTime() < LATE_MS ? { call: row, session: row.session, tenant: row.case.externalUser.tenant } : null;
  if (!(OPEN as readonly string[]).includes(row.status) || row.expiresAt <= app.now()) return null;
  if (row.session.status !== "ACTIVE" || row.session.expiresAt <= app.now()) return null;
  return { call: row, session: row.session, tenant: row.case.externalUser.tenant };
}

interface Situation {
  open: boolean;
  /** `shown`: the officer has opened its interface on the user's screen. `before`: what to settle in conversation first. */
  step: { type: string; before: string; instruction: string; problem: string | null; attempts_left: number; shown: boolean } | null;
  steps_left: number;
  /** What is behind the user and what is still to come, in order, so that the officer can say where they are. */
  done: string[];
  ahead: string[];
  /** The document the user chose, and the kinds that are accepted. */
  document: { type: string; country: string } | null;
  accepted: string[];
  declaration: { id: string; text: string } | null;
}
const HIDDEN = ["WELCOME", "FACE_MATCHING", "EVIDENCE_VALIDATION"];
/** How far the user is and which document they use. No name, number, picture, score or reason for a review: the language model cannot repeat what it never had. */
async function situation(app: App, tx: Tx, tenant: Tenant, call: Call): Promise<Situation> {
  const c = await loadCase(tx, call.caseId);
  const step = c.status === "IN_PROGRESS" ? currentUserStep(c.steps) : undefined;
  const doc = await tx.identityDocument.findFirst({ where: { caseId: c.id, supersededAt: null } });
  // Read again: the officer's own tools change it during the call.
  const { panelStepId } = await tx.call.findUniqueOrThrow({ where: { id: call.id }, select: { panelStepId: true } });
  const mine = [...c.steps].sort((a, b) => a.position - b.position).filter((s) => !HIDDEN.includes(s.type) && s.status !== "NOT_APPLICABLE");
  return {
    open: Boolean(step),
    done: mine.filter((s) => isDone(s.status)).map((s) => s.type),
    ahead: step ? mine.filter((s) => !isDone(s.status) && s.id !== step.id).map((s) => s.type) : [],
    document: doc && { type: doc.type, country: doc.country },
    accepted: definitionOf(c).documents.map((d) => d.type),
    // Read out word for word. It never goes through the language model, which could change what someone declares.
    declaration: step?.type === "VIDEO_DECLARATION" ? await sentenceToRead(app, tx, tenant, call.sessionId, step.id) : null,
    step: step ? { type: step.type, ...guide(step.type, step.code), attempts_left: Math.max(0, step.maxAttempts - step.attempts), shown: panelStepId === step.id } : null,
    steps_left: step ? c.steps.filter((s) => !isDone(s.status) && !["FACE_MATCHING", "EVIDENCE_VALIDATION"].includes(s.type)).length : 0,
  };
}

/** Asked every second or two during a call. The screen is the user's, so this is how the officer sees what happened there. */
export async function officerView(app: App, { call, tenant }: OfficerContext): Promise<object> {
  const { now, settings } = await forTenant(app, tenant.id, async (tx) => ({ now: await situation(app, tx, tenant, call), settings: await callSettings(tx, tenant.id) }));
  const face = call.faceSince ? { number: call.faceNumber, ends_at: new Date(call.faceSince.getTime() + (settings.videoMinutes * 60 - call.faceSeconds) * 1000).toISOString() } : null;
  const recording = await recordingOf(app, call);
  return { language: call.language, platform: tenant.name, ends_at: call.expiresAt.toISOString(), recorded: recording !== null, transcript: recording?.transcript ?? false, ...now, face, mode: call.mode };
}

/** Asked once, before the first word: who speaks, with which voice and through which services. Holds no key and nothing about the user. */
export async function officerSetup(app: App, { call, tenant }: OfficerContext): Promise<object> {
  return forTenant(app, tenant.id, async (tx) => {
    const { language_model, hearing, speaking, answer_tokens } = providerView(await providerSettings(tx, tenant.id));
    const officer = call.officerId ? await tx.officer.findUnique({ where: { id: call.officerId } }) : null;
    const voice = officer && (officer.voices as unknown as Record<string, OfficerVoice>)[call.language];
    return { language_model, hearing, speaking, answer_tokens, officer: officer && voice ? { ...voice, avatar: officer.avatar, manner: officer.manner } : null };
  });
}

export async function officerJoined(app: App, { call, tenant }: OfficerContext): Promise<void> {
  await forTenant(app, tenant.id, (tx) => tx.call.updateMany({ where: { id: call.id, status: "STARTING" }, data: { status: "ACTIVE", startedAt: app.now() } }));
}

export async function officerLeft(app: App, { call, tenant }: OfficerContext, reason: EndReason): Promise<void> {
  await forTenant(app, tenant.id, (tx) => finish(app, tx, call, reason === "PROVIDER_FAILURE" ? "FAILED" : "ENDED", reason, OFFICER));
  await closeRooms(app, [call]);
}

/** What of it the language model gets. The sentence of the declaration is not among it: the officer only reads that out. */
const forModel = ({ declaration: _, ...rest }: Situation): Omit<Situation, "declaration"> => rest;

export interface ToolCall {
  tool: OfficerTool;
  topic?: Topic;
  kind?: string;
  /** For `open_step`: the step the officer means, and what the user said about the document. */
  step?: string;
  document?: string;
  country?: string;
}

/**
 * Shows the interface of the step that the workflow asks for now, or takes it away. This is all the officer can do to the
 * screen: which step that is, and whether it is done, stays with the workflow. A step that is finished closes by itself.
 */
async function setPanel(app: App, { call, tenant }: OfficerContext, input: ToolCall | null): Promise<object> {
  const result = await forTenant(app, tenant.id, async (tx) => {
    const put = (panelStepId: string | null, panelDocument: string | null = null, panelCountry: string | null = null): Promise<unknown> =>
      tx.call.updateMany({ where: { id: call.id, status: { in: [...OPEN] } }, data: { panelStepId, panelDocument, panelCountry } });
    if (!input) {
      await put(null);
      return { closed: true };
    }
    const c = await loadCase(tx, call.caseId);
    const step = c.status === "IN_PROGRESS" ? currentUserStep(c.steps) : undefined;
    if (!step) return { opened: false, reason: "Everything is done. There is nothing to open." };
    // The officer names what it opens. Otherwise it could announce one thing while the screen shows another.
    if (input.step !== step.type) return { opened: false, reason: `Not this one. What is to do now is ${step.type}.`, ...forModel(await situation(app, tx, tenant, call)) };
    const choosing = step.type === "DOCUMENT_SELECTION";
    await put(step.id, choosing && definitionOf(c).documents.some((d) => d.type === input.document) ? input.document! : null, choosing ? input.country ?? null : null);
    const { step: now } = await situation(app, tx, tenant, call);
    return { opened: true, step: now };
  });
  await app.rooms?.tell(roomOf(call)).catch(() => undefined);
  return result;
}
/** Every use is audited, also one that changed nothing. */
export async function useTool(app: App, officer: OfficerContext, input: ToolCall): Promise<object> {
  const { call, session, tenant } = officer;
  const run = async (): Promise<object> => {
    switch (input.tool) {
      case "get_current_step": {
        // This answer goes to the language model. The sentence does not: the officer gets it another way and only reads it out.
        return forModel(await forTenant(app, tenant.id, (tx) => situation(app, tx, tenant, call)));
      }
      case "open_step":
        return setPanel(app, officer, input);
      case "close_step":
        return setPanel(app, officer, null);
      case "explain": {
        const c = await forTenant(app, tenant.id, (tx) => loadCase(tx, call.caseId));
        const recording = await recordingOf(app, call);
        return { text: explain(input.topic!, { platform: tenant.name, documents: definitionOf(c).documents.map((d) => d.type), documentDays: tenant.evidenceRetentionDays, faceDays: tenant.selfieRetentionDays, recording: recording && { days: recording.retentionDays, transcript: recording.transcript } }) };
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
    data: { tool: input.tool, ...(input.topic ? { topic: input.topic } : {}), ...(input.step ? { step: input.step } : {}), ...(input.document ? { document: input.document } : {}), ...(input.country ? { country: input.country } : {}) },
  }));
  return result;
}

/** For the worker: looks after the recorders, and ends a call that has to be recorded and is not. */
export async function followRecordings(app: App): Promise<void> {
  const over = await followRecorders(app);
  for (const call of over) await forTenant(app, call.tenantId, (tx) => finish(app, tx, call, "FAILED", "RECORDING_FAILURE", ENGINE));
  await closeRooms(app, over);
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
