import type { SpeechToText, Spoken } from "../adapters/engines.js";
import { ApiError, cipherFor, forTenant, publicId, type App, type Tx } from "../core/app.js";
import { uuid } from "../core/crypto.js";
import { codeWasSaid, declarationText, DEFAULT_TEMPLATES, nameWasSaid, newCode, sentenceWasSaid, textToReadOut, type Language } from "../domain/declaration.js";
import { afterFailedTry, BACKGROUND_STEPS, isDone, USER_STATUSES } from "../domain/workflow.js";
import type { Declaration, DeclarationSettings, SpeechSettings, Tenant } from "../gen/client.js";
import { loadCase, lockCase, type FullCase } from "./cases.js";
import { addEvidence, dropObject, readObject, storeObject } from "./evidence.js";
import { advance, confirmedName, CONSENT_VERSION, onCurrentStep, recordResult, type UserContext } from "./journey.js";
import { enginesFor } from "./providers.js";
import { audit, ENGINE, timeline, type Actor } from "./records.js";

/** Long enough to read the sentence twice, too short to prepare a video elsewhere. */
const OPEN_MS = 5 * 60_000;
/** The consent of someone who was told that another company turns the sound into text. */
const OUTSIDE = "DECLARATION_OUTSIDE";

const templateOf = (settings: DeclarationSettings, language: Language): string => (settings.templates as Partial<Record<Language, string>>)[language] ?? DEFAULT_TEMPLATES[language];
export const declarationSettings = (tx: Tx, tenantId: string): Promise<DeclarationSettings> => tx.declarationSettings.findUniqueOrThrow({ where: { tenantId } });
export const speechSettings = (tx: Tx, tenantId: string): Promise<SpeechSettings> => tx.speechSettings.findUniqueOrThrow({ where: { tenantId } });

/** Writes the sentence for this session. Every call makes a new code, and the one before is no longer good. */
export async function startDeclaration(app: App, user: UserContext, stepId: string, language: Language, outside: boolean): Promise<object> {
  let out: object = {};
  await onCurrentStep(app, user, stepId, ["VIDEO_DECLARATION"], async (tx, c, step) => {
    const name = await confirmedName(app, tx, user.tenant, c.id);
    if (!name) throw new ApiError(409, "STEP_NOT_ACTIVE", "Confirm the details first.");
    const settings = await declarationSettings(tx, user.tenant.id);
    const now = app.now();
    // Agreeing to be filmed is a separate choice. The browser asks for it right before.
    await tx.consent.create({ data: { id: uuid(), tenantId: user.tenant.id, caseId: c.id, kind: outside ? OUTSIDE : "DECLARATION", textVersion: CONSENT_VERSION, language, accepted: true, createdAt: now } });
    await tx.declaration.updateMany({ where: { stepId, receivedAt: null, expiresAt: { gt: now } }, data: { expiresAt: now } });
    const [id, code] = [uuid(), newCode()];
    const text = declarationText(templateOf(settings, language), name, user.tenant.name, code);
    const cipher = cipherFor(app, user.tenant);
    const expiresAt = new Date(now.getTime() + OPEN_MS);
    await tx.declaration.create({
      data: {
        id, tenantId: user.tenant.id, caseId: c.id, stepId: step.id, sessionId: user.session.id, language, expiresAt, createdAt: now,
        textEnc: cipher.text(text, `declaration:${id}:text`), nameEnc: cipher.text(name, `declaration:${id}:name`), codeEnc: cipher.text(code, `declaration:${id}:code`),
      },
    });
    await audit(app, tx, { tenantId: user.tenant.id, actor: { type: "user", id: null }, action: "declaration.issue", targetType: "declaration", targetId: publicId("dcl", id), caseId: c.id, data: { language } });
    out = { id: publicId("dcl", id), text, expires_at: expiresAt.toISOString(), max_seconds: settings.maxSeconds };
  });
  return out;
}

/** By its first bytes. What it claims to be is never trusted. */
export function videoType(data: Buffer): string | null {
  if (data.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3]))) return "video/webm";
  return data.subarray(4, 8).toString("latin1") === "ftyp" ? "video/mp4" : null;
}

/** Takes the video in and lets the worker check it. Checking takes longer than a request should. */
export async function submitDeclaration(app: App, user: UserContext, stepId: string, declarationId: string, video: Buffer): Promise<void> {
  const open = { id: declarationId, stepId, sessionId: user.session.id, receivedAt: null, expiresAt: { gt: app.now() } };
  const expired = (): ApiError => new ApiError(409, "DECLARATION_EXPIRED", "Start the declaration again.");
  if (!(await forTenant(app, user.tenant.id, (tx) => tx.declaration.findFirst({ where: open })))) throw expired();
  const contentType = videoType(video);
  if (!contentType || video.length < 10_000) throw new ApiError(400, "FILE_INVALID", "The file is not a WebM or MP4 video.");
  const stored = await storeObject(app, user.tenant, user.session.caseId, "DECLARATION", video);
  try {
    await onCurrentStep(app, user, stepId, ["VIDEO_DECLARATION"], async (tx, c, step) => {
      await addEvidence(app, tx, user.tenant, step, "DECLARATION", contentType, stored);
      const claimed = await tx.declaration.updateMany({ where: open, data: { receivedAt: app.now(), evidenceId: stored.id } });
      if (claimed.count !== 1) throw expired();
      await tx.step.update({ where: { id: step.id }, data: { status: "CHECKING", code: null } });
      await tx.job.create({ data: { id: uuid(), tenantId: user.tenant.id, caseId: c.id, kind: "CHECK_DECLARATION", nextAttemptAt: app.now(), createdAt: app.now() } });
    });
  } catch (err) {
    await dropObject(app, stored);
    throw err;
  }
}

/** Whether another company would listen. The user is told before agreeing to be filmed. */
export const listensOutside = (app: App, s: SpeechSettings): boolean => s.declarations === "elevenlabs" && s.elevenLabsPermission !== null && app.speech.elevenLabs !== null;
/** Null when nobody is set up to listen. The platform's own server is the default; another company needs a named permission, and this user's. */
function listener(app: App, settings: SpeechSettings, agreed: boolean): SpeechToText | null {
  if (agreed && listensOutside(app, settings)) return app.speech.elevenLabs!(settings.elevenLabsKeepNothing);
  return app.speech.own;
}

interface Checked {
  heard: Spoken | null;
  code: boolean | null;
  name: boolean | null;
  sentence: boolean | null;
}

/**
 * What a declaration leads to. The code is strict, because it alone shows that the video was made just now.
 * Everything that is only unclear goes to a person. Nothing here rejects anyone.
 */
export function judge(problem: string | null, engineCodes: string[], configured: boolean, facesSame: boolean, c: Checked): { retry: string | null; review: string | null } {
  if (problem) return { retry: problem, review: null };
  if (c.code === false) return { retry: "CODE_NOT_HEARD", review: null };
  if (!configured || c.code === null) return { retry: null, review: "NOT_CONFIGURED" };
  if (engineCodes.length) return { retry: null, review: engineCodes[0]! };
  if (!facesSame) return { retry: null, review: "NOT_CLEAR" };
  if (c.sentence === false) return { retry: null, review: "SENTENCE_NOT_WHOLE" };
  if (c.name !== true) return { retry: null, review: "NAME_NOT_CLEAR" };
  return { retry: null, review: null };
}

/** For the worker. Rejects when the engine or the speech service cannot be reached; the job is then tried again. */
export async function checkDeclaration(app: App, tenant: Tenant, caseId: string): Promise<void> {
  const found = await forTenant(app, tenant.id, async (tx) => {
    const c = await loadCase(tx, caseId);
    const step = c.steps.find((s) => s.type === "VIDEO_DECLARATION" && s.status === "CHECKING");
    const row = step && await tx.declaration.findFirst({ where: { stepId: step.id, receivedAt: { not: null }, checkedAt: null }, orderBy: { receivedAt: "desc" }, include: { evidence: true } });
    if (!row?.evidence) return null;
    const selfie = await tx.evidence.findFirst({ where: { caseId, kind: "SELFIE", supersededAt: null } });
    const faces = c.steps.find((s) => s.type === "PASSIVE_LIVENESS");
    const consent = await tx.consent.findFirst({ where: { caseId, kind: { in: ["DECLARATION", OUTSIDE] } }, orderBy: { createdAt: "desc" } });
    return { row, video: row.evidence, selfie, look: faces?.code !== "BIOMETRIC_DECLINED", settings: await declarationSettings(tx, tenant.id), speech: await speechSettings(tx, tenant.id), outside: consent?.kind === OUTSIDE };
  });
  if (!found) return;
  const { row, video, selfie, look, settings, speech, outside } = found;
  const cipher = cipherFor(app, tenant);
  const language = row.language as Language;
  const [code, name] = [cipher.readText(row.codeEnc!, `declaration:${row.id}:code`), cipher.readText(row.nameEnc!, `declaration:${row.id}:name`)];

  const watched = await (await enginesFor(app, tenant.id)).videos.watch(await readObject(app, tenant, video), look && selfie ? await readObject(app, tenant, selfie) : null, look);
  const configured = watched.outcome.engine !== "none";
  const by = listener(app, speech, outside);
  const heard = watched.sound && by ? await by.write(watched.sound, language) : null;
  const checked: Checked = {
    heard,
    code: heard && codeWasSaid(heard.text, code, language), name: heard && nameWasSaid(heard.text, name), sentence: heard && sentenceWasSaid(heard.text, templateOf(settings, language)),
  };
  const problem = watched.outcome.problem ?? (configured && !watched.sound ? "NO_SOUND" : null);
  const { retry, review } = judge(problem, watched.outcome.codes, configured, watched.outcome.verdict === "PASS", checked);

  await finish(app, tenant, caseId, row, async (tx, step) => {
    await recordResult(app, tx, tenant.id, caseId, "VIDEO_DECLARATION", "DECLARATION:SELFIE", [video.id, ...(look && selfie ? [selfie.id] : [])], watched.outcome);
    await tx.declaration.update({
      where: { id: row.id },
      data: {
        checkedAt: app.now(), seconds: watched.seconds || null, codeHeard: checked.code, nameHeard: checked.name, textHeard: checked.sentence,
        ...(heard ? { heardEnc: cipher.text(heard.text, `declaration:${row.id}:heard`), heardBy: heard.by, confidence: heard.confidence } : {}),
      },
    });
    // Only our own server costs nothing by use.
    if (heard && by !== app.speech.own && watched.seconds) await tx.usageRecord.create({ data: { id: uuid(), tenantId: tenant.id, caseId, provider: "elevenlabs", model: heard.by.replace("ElevenLabs ", ""), unit: "STT_SECONDS", amount: watched.seconds, createdAt: app.now() } });
    const next = retry ? afterFailedTry(step.attempts + 1, step.maxAttempts) : review ? "NEEDS_REVIEW" : "PASSED";
    return { next, code: retry ?? review };
  });
}

/** After the last try of the job. The service failed, not the user, so the user goes on. */
export async function declarationNotChecked(app: App, tenant: Tenant, caseId: string): Promise<void> {
  await finish(app, tenant, caseId, null, async () => ({ next: "NEEDS_REVIEW", code: "TECHNICAL_ERROR" }));
}

type Verdict = { next: "RETRY" | "NEEDS_REVIEW" | "PASSED"; code: string | null };
async function finish(app: App, tenant: Tenant, caseId: string, row: Declaration | null, decide: (tx: Tx, step: FullCase["steps"][number]) => Promise<Verdict>): Promise<void> {
  await forTenant(app, tenant.id, async (tx) => {
    const c = await lockCase(tx, caseId);
    const step = c.steps.find((s) => s.type === "VIDEO_DECLARATION");
    if (step?.status !== "CHECKING") return;
    // The case may have been cancelled or have expired meanwhile. Then nothing is left to do.
    if (c.status !== "IN_PROGRESS") return;
    if (row && (await tx.declaration.findUnique({ where: { id: row.id } }))?.checkedAt) return;
    const { next, code } = await decide(tx, step);
    await tx.step.update({ where: { id: step.id }, data: { status: next, code, attempts: step.attempts + 1 } });
    await tx.stepAttempt.create({ data: { id: uuid(), tenantId: tenant.id, stepId: step.id, sessionId: row?.sessionId ?? null, outcome: next, code, createdAt: app.now() } });
    await timeline(app, tx, tenant.id, caseId, "step.finished", ENGINE, { step: step.type, status: next, code });
    await advance(app, tx, tenant, caseId);
  });
}

/** What the officer reads out, without the name. Null when no sentence is on the screen. */
export async function sentenceToRead(app: App, tx: Tx, tenant: Tenant, sessionId: string, stepId: string): Promise<{ id: string; text: string } | null> {
  const row = await tx.declaration.findFirst({ where: { stepId, sessionId, receivedAt: null, expiresAt: { gt: app.now() } }, orderBy: { createdAt: "desc" } });
  if (!row) return null;
  const language = row.language as Language;
  return { id: publicId("dcl", row.id), text: textToReadOut(templateOf(await declarationSettings(tx, tenant.id), language), language, tenant.name, cipherFor(app, tenant).readText(row.codeEnc!, `declaration:${row.id}:code`)) };
}

/** Switches the declaration on or off for one case while the user still has something to do. Later, a reviewer asks for it by "repeat". */
export async function requireDeclaration(app: App, tx: Tx, tenant: Tenant, caseId: string, input: { expected_version: number; required: boolean; reason_code: string }, actor: Actor): Promise<FullCase> {
  const c = await lockCase(tx, caseId);
  if (c.version !== input.expected_version) throw new ApiError(409, "VERSION_CONFLICT", "The case has changed. Load it again.");
  const step = c.steps.find((s) => s.type === "VIDEO_DECLARATION");
  if (!step) throw new ApiError(422, "WORKFLOW_UNSUPPORTED", "The workflow of this case has no video declaration.", [{ step: "VIDEO_DECLARATION" }]);
  const from = input.required ? ["NOT_APPLICABLE"] : ["PENDING", "ACTIVE", "RETRY"];
  // Taking away the only step that a user was asked to repeat would leave the case open with nothing to do.
  const onlyOne = !input.required && c.status !== "IN_PROGRESS" && !c.steps.some((s) => s.id !== step.id && !isDone(s.status) && !(BACKGROUND_STEPS as string[]).includes(s.type));
  if (!USER_STATUSES.includes(c.status) || !from.includes(step.status) || onlyOne) throw new ApiError(409, "INVALID_TRANSITION", "The declaration cannot be changed at this point.");
  await tx.step.update({ where: { id: step.id }, data: { status: input.required ? "PENDING" : "NOT_APPLICABLE", code: null } });
  await tx.case.update({ where: { id: c.id }, data: { version: { increment: 1 }, updatedAt: app.now() } });
  await audit(app, tx, { tenantId: tenant.id, actor, action: "case.declaration", targetType: "case", targetId: publicId("case", c.id), caseId: c.id, data: { required: input.required, reason_code: input.reason_code } });
  // It may have been the last thing to do.
  if (c.status === "IN_PROGRESS") await advance(app, tx, tenant, c.id);
  return loadCase(tx, c.id);
}

/** What the reviewers see of each video that was sent. */
export async function declarationsOf(app: App, tx: Tx, tenant: Tenant, caseId: string): Promise<object[]> {
  const cipher = cipherFor(app, tenant);
  const rows = await tx.declaration.findMany({ where: { caseId, receivedAt: { not: null } }, orderBy: { receivedAt: "asc" } });
  return rows.map((d) => ({
    id: publicId("dcl", d.id), language: d.language, evidence_id: d.evidenceId && publicId("evd", d.evidenceId), received_at: d.receivedAt!.toISOString(), checked_at: d.checkedAt?.toISOString() ?? null, seconds: d.seconds,
    text: d.textEnc && cipher.readText(d.textEnc, `declaration:${d.id}:text`), heard: d.heardEnc && cipher.readText(d.heardEnc, `declaration:${d.id}:heard`),
    heard_by: d.heardBy, confidence: d.confidence, code_heard: d.codeHeard, name_heard: d.nameHeard, sentence_heard: d.textHeard,
  }));
}

/** The words go with the video. */
export const forgetDeclaration = (tx: Tx, evidenceId: string): Promise<unknown> =>
  tx.declaration.updateMany({ where: { evidenceId }, data: { textEnc: null, nameEnc: null, codeEnc: null, heardEnc: null } });
