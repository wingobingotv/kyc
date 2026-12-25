import { createHash } from "node:crypto";
import { open, readdir, stat, unlink } from "node:fs/promises";
import { join } from "node:path";
import { Readable } from "node:stream";
import { readMp4 } from "../adapters/mp4.js";
import { ApiError, asPlatform, cipherFor, forTenant, notFound, publicId, type App, type Tx } from "../core/app.js";
import { uuid } from "../core/crypto.js";
import { currentUserStep, OPEN_STATUSES } from "../domain/workflow.js";
import type { Call, Case, Recording, RecordingPart, RecordingSettings, RecordingStatus, Tenant } from "../gen/client.js";
import { loadCase, publish, type SessionMode } from "./cases.js";
import { audit, ENGINE, timeline, type Actor } from "./records.js";
import { forgetText } from "./reports.js";

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const DAY = 24 * 60 * MINUTE;
/** The file is encrypted and stored in pieces, so that a viewer can jump to any moment without loading all of it. */
export const PIECE = 4 * 1024 * 1024;
/** After a failure a new recorder starts in the same room, up to this many in all. */
const TRIES = { CALL: 3, FACE: 2 };
/** The plain file waits this long for a storage that is down. */
const SAVE_DELAYS = [10 * SECOND, MINUTE, 5 * MINUTE, 30 * MINUTE, 2 * 60 * MINUTE, 6 * 60 * MINUTE];
const SAVE_LEASE = 15 * MINUTE;
/** One opening, with its reason, is good for this long. */
const VIEW_FOR = 30 * MINUTE;
const RUNNING: RecordingStatus[] = ["STARTING", "RECORDING"];
const UNSETTLED: RecordingStatus[] = [...RUNNING, "FINALIZING"];

export type PartKind = keyof typeof TRIES;
export interface RecordingOffer {
  /** Exactly what is offered, in short. The page sends it back, so that nobody agrees to something they were not shown. */
  terms: string;
  video: boolean;
  required: boolean;
  transcript: boolean;
  days: number;
}
export const recordingSettings = (tx: Tx, tenantId: string): Promise<RecordingSettings> => tx.recordingSettings.findUniqueOrThrow({ where: { tenantId } });

/** Null when a session of this kind is not recorded in this case. A chat has no sound and no picture, so it never is. */
export function recordingOffer(app: App, s: RecordingSettings, c: Pick<Case, "recordCalls">, mode: SessionMode): RecordingOffer | null {
  if (!app.config.recordingsDir || s.mode === "off" || !c.recordCalls || mode === "chat") return null;
  const video = s.mode === "video" && app.config.faces && mode === "video";
  const terms = `${video ? "video" : "audio"}${s.transcript ? "+text" : ""};${s.retentionDays}d${s.required ? ";required" : ""}`;
  return { terms, video, required: s.required, transcript: s.transcript, days: s.retentionDays };
}
/** A platform that wants every call recorded has no calls while nothing can be recorded. */
export const recordingMissing = (app: App, s: RecordingSettings, c: Pick<Case, "recordCalls">): boolean => s.required && c.recordCalls && !app.config.recordingsDir;

// ---- While the call runs

const fileOf = (app: App, part: Pick<RecordingPart, "id">): string => join(app.config.recordingsDir!, `${part.id}.mp4`);

/** Starts a recorder in a room that is open. False when it did not start: the worker sees that and tries again. */
export async function startRecorder(app: App, recording: Recording, kind: PartKind, room: string): Promise<boolean> {
  const part = await forTenant(app, recording.tenantId, (tx) => tx.recordingPart.create({ data: { id: uuid(), tenantId: recording.tenantId, recordingId: recording.id, kind, room, createdAt: app.now(), nextAttemptAt: app.now() } }));
  try {
    const source = kind === "CALL" ? "call" : recording.mode === "video" ? "face" : "face-sound";
    const egressId = await app.rooms!.record(room, { source, file: fileOf(app, part), quality: recording.quality });
    await forTenant(app, recording.tenantId, (tx) => tx.recordingPart.update({ where: { id: part.id }, data: { egressId } }));
    return true;
  } catch (err) {
    app.log.error({ recording: recording.id, part: part.id, error: err instanceof Error ? err.name : "Error" }, "recorder not started");
    return false;
  }
}

type Followed = RecordingPart & { recording: Recording & { call: Call } };

/** For the worker, every two seconds. Returns the calls that may not go on, because they have to be recorded and cannot be. */
export async function followRecorders(app: App): Promise<Call[]> {
  if (!app.rooms) return [];
  const parts = await asPlatform(app, (tx) => tx.recordingPart.findMany({ where: { status: { in: RUNNING } }, include: { recording: { include: { call: true } } }, take: 200 }));
  const over: Call[] = [];
  for (const part of parts) {
    // A media server that does not answer says nothing about the recording. It is asked again in two seconds.
    const mustEnd = await follow(app, part).catch((err: unknown) => {
      app.log.warn({ part: part.id, error: err instanceof Error ? err.name : "Error" }, "recorder not checked");
      return false;
    });
    if (mustEnd) over.push(part.recording.call);
  }
  await settle(app);
  return over;
}

async function follow(app: App, part: Followed): Promise<boolean> {
  const { call } = part.recording;
  const age = app.now().getTime() - part.createdAt.getTime();
  const change = (data: Partial<Pick<RecordingPart, "status" | "attempts" | "startedAt" | "durationMs" | "sizeBytes" | "nextAttemptAt">>): Promise<unknown> =>
    forTenant(app, part.tenantId, (tx) => tx.recordingPart.updateMany({ where: { id: part.id, status: { in: RUNNING } }, data }));
  if (!part.egressId) return age > 15 * SECOND ? failPart(app, part, "NOT_STARTED") : false;

  // In this order: a recorder that says it is running after it was seen to be missing from the room has died.
  const inRoom = await app.rooms!.isRecorded(part.room);
  const seen = await app.rooms!.recorder(part.egressId);
  if (!seen) return failPart(app, part, "RECORDER_LOST");
  if (seen.state === "failed") return failPart(app, part, "RECORDER_FAILED");
  if (seen.state === "done") {
    await change({ status: "FINALIZING", startedAt: seen.startedAt, durationMs: seen.durationMs, sizeBytes: seen.sizeBytes, attempts: 0, nextAttemptAt: app.now() });
    return false;
  }
  if (seen.state === "running" && inRoom === false) {
    if (part.attempts) return failPart(app, part, "RECORDER_LOST");
    await change({ attempts: 1 });
    return false;
  }
  if (seen.state === "running" && (part.status === "STARTING" || part.attempts)) {
    await change({ status: "RECORDING", attempts: 0 });
    await forTenant(app, part.tenantId, async (tx) => {
      const { count } = await tx.recording.updateMany({ where: { id: part.recordingId, status: "STARTING" }, data: { status: "RECORDING" } });
      if (count) await timeline(app, tx, part.tenantId, part.recording.caseId, "recording.started", ENGINE);
    });
  }
  const late = (seen.state === "starting" && age > MINUTE) || (call.endedAt !== null && app.now().getTime() - call.endedAt.getTime() > 10 * MINUTE);
  return late ? failPart(app, part, "NOT_FINISHED") : false;
}

/** True when the call has to end because of this. */
async function failPart(app: App, part: Followed, error: string): Promise<boolean> {
  if (part.egressId) await app.rooms!.stopRecorder(part.egressId).catch(() => undefined);
  const next = await forTenant(app, part.tenantId, async (tx) => {
    const { count } = await tx.recordingPart.updateMany({ where: { id: part.id, status: { in: RUNNING } }, data: { status: "FAILED", error } });
    if (!count) return "nothing";
    await timeline(app, tx, part.tenantId, part.recording.caseId, "recording.interrupted", ENGINE, { part: part.kind, error });
    const call = await tx.call.findUniqueOrThrow({ where: { id: part.recording.callId } });
    const running = (call.status === "STARTING" || call.status === "ACTIVE") && call.expiresAt > app.now();
    if (!running || (part.kind === "FACE" && !(call.faceSince && part.room.endsWith(`_face_${call.faceNumber}`)))) return "nothing";
    return (await tx.recordingPart.count({ where: { recordingId: part.recordingId, room: part.room } })) < TRIES[part.kind as PartKind] ? "again" : "over";
  });
  app.log.error({ recording: part.recordingId, part: part.id, error, next }, "recording interrupted");
  if (next === "again") await startRecorder(app, part.recording, part.kind as PartKind, part.room);
  return next === "over" && part.recording.required;
}

/** After the call, once every file is proven or lost. Only a recording without a gap is COMPLETED. */
async function settle(app: App): Promise<void> {
  const ready = await asPlatform(app, (tx) => tx.recording.findMany({
    where: { status: { in: UNSETTLED }, call: { status: { in: ["ENDED", "FAILED"] } }, parts: { none: { status: { in: UNSETTLED } } } },
    include: { parts: true, case: { include: { externalUser: { include: { tenant: true } } } } }, take: 50,
  }));
  for (const r of ready) {
    const good = r.parts.filter((p) => p.status === "COMPLETED").length;
    const status = !good ? "FAILED" : good === r.parts.length ? "COMPLETED" : "PARTIAL";
    await forTenant(app, r.tenantId, async (tx) => {
      const { count } = await tx.recording.updateMany({ where: { id: r.id, status: { in: UNSETTLED } }, data: { status, finishedAt: app.now() } });
      if (!count) return;
      await timeline(app, tx, r.tenantId, r.caseId, "recording.finished", ENGINE, { status });
      await publish(app, tx, r.case.externalUser.tenant, await loadCase(tx, r.caseId), good ? "recording.completed" : "recording.failed", { recording_id: publicId("rec", r.id), recording_status: status });
    });
  }
}

// ---- After the recorder has finished: check, encrypt, store, read back

/** The file itself is wrong. Trying again cannot help. */
class BadFile extends Error {}

export async function saveRecordings(app: App): Promise<number> {
  if (!app.config.recordingsDir) return 0;
  const due = await asPlatform(app, (tx) => tx.recordingPart.findMany({
    where: { status: "FINALIZING", nextAttemptAt: { lte: app.now() } }, orderBy: { nextAttemptAt: "asc" }, take: 5,
    include: { recording: { include: { case: { include: { externalUser: { include: { tenant: true } } } } } } },
  }));
  for (const part of due) {
    const { recording } = part;
    const { tenant } = recording.case.externalUser;
    // Two workers can run at once: the one that counts this try up has it.
    const mine = await forTenant(app, tenant.id, (tx) => tx.recordingPart.updateMany({ where: { id: part.id, status: "FINALIZING", attempts: part.attempts }, data: { attempts: { increment: 1 }, nextAttemptAt: new Date(app.now().getTime() + SAVE_LEASE) } }));
    if (!mine.count) continue;
    try {
      const { sha256, durationMs } = await save(app, tenant, recording, part);
      await forTenant(app, tenant.id, async (tx) => {
        await tx.recordingPart.update({ where: { id: part.id }, data: { status: "COMPLETED", sha256, durationMs, error: null } });
        await audit(app, tx, {
          tenantId: tenant.id, actor: ENGINE, action: "recording.store", targetType: "recording", targetId: publicId("rec", recording.id), caseId: recording.caseId,
          data: { part: publicId("part", part.id), kind: part.kind, sha256, size: part.sizeBytes, duration_ms: durationMs },
        });
      });
      await unlink(fileOf(app, part)).catch(() => app.log.error({ part: part.id }, "plain recording not deleted"));
    } catch (err) {
      const delay = err instanceof BadFile ? undefined : SAVE_DELAYS[part.attempts];
      const error = err instanceof BadFile ? err.message : "STORAGE_FAILED";
      app.log.error({ part: part.id, error, cause: err instanceof Error ? err.name : "Error", retry: delay !== undefined }, "recording not saved");
      if (delay === undefined) await deletePieces(app, recording, part.id).catch(() => undefined);
      await forTenant(app, tenant.id, async (tx) => {
        await tx.recordingPart.update({ where: { id: part.id }, data: delay === undefined ? { status: "FAILED", error } : { error, nextAttemptAt: new Date(app.now().getTime() + delay) } });
        if (delay === undefined) await timeline(app, tx, tenant.id, recording.caseId, "recording.interrupted", ENGINE, { part: part.kind, error });
      });
    }
  }
  return due.length;
}

const keyOf = (r: Pick<Recording, "tenantId" | "caseId">, partId: string): string => `tenant/${r.tenantId}/cases/${r.caseId}/recordings/${partId}`;
/** Ties each piece to its place: pieces cannot be swapped, left out or taken from another recording. */
const sealOf = (key: string, i: number, pieces: number): string => `${key}/${i}/${pieces}`;

async function save(app: App, tenant: Tenant, recording: Recording, part: RecordingPart): Promise<{ sha256: string; durationMs: number }> {
  const file = await open(fileOf(app, part), "r").catch((err: NodeJS.ErrnoException) => {
    throw err.code === "ENOENT" ? new BadFile("FILE_MISSING") : err;
  });
  try {
    const { size } = await file.stat();
    if (!size || size !== part.sizeBytes || !part.startedAt) throw new BadFile("SIZE_MISMATCH");
    const media = await readMp4(file, size);
    if (!media?.sound || (part.kind === "FACE" && recording.mode === "video" && !media.picture)) throw new BadFile("FILE_DAMAGED");
    // What the recorder says it recorded is really in the file. A few seconds at the edges are normal.
    if (Math.abs(media.durationMs - (part.durationMs ?? 0)) > Math.max(5 * SECOND, media.durationMs * 0.05)) throw new BadFile("DURATION_MISMATCH");

    const pieces = Math.ceil(size / PIECE);
    // Before the first piece, so that a half-stored file can always be cleaned up.
    await forTenant(app, tenant.id, (tx) => tx.recordingPart.update({ where: { id: part.id }, data: { pieces } }));
    const cipher = cipherFor(app, tenant);
    const key = keyOf(recording, part.id);
    const written = createHash("sha256");
    for (let i = 0; i < pieces; i++) {
      const wanted = Math.min(PIECE, size - i * PIECE);
      const { buffer, bytesRead } = await file.read(Buffer.alloc(wanted), 0, wanted, i * PIECE);
      if (bytesRead !== wanted) throw new BadFile("SIZE_MISMATCH");
      written.update(buffer);
      await app.storage.put(`${key}/${i}`, cipher.bytes(buffer, sealOf(key, i, pieces)));
    }
    const sha256 = written.digest("hex");
    const stored = createHash("sha256");
    for (let i = 0; i < pieces; i++) stored.update(cipher.readBytes(await app.storage.get(`${key}/${i}`), sealOf(key, i, pieces)));
    if (stored.digest("hex") !== sha256) throw new Error("Stored recording differs");
    return { sha256, durationMs: media.durationMs };
  } finally {
    await file.close();
  }
}

async function deletePieces(app: App, recording: Recording, partId: string): Promise<void> {
  const { pieces } = await forTenant(app, recording.tenantId, (tx) => tx.recordingPart.findUniqueOrThrow({ where: { id: partId } }));
  for (let i = 0; i < (pieces ?? 0); i++) await app.storage.delete(`${keyOf(recording, partId)}/${i}`);
}

/** Pictures, sound and words go. The rows stay without them: that there was a recording, its hash, and who opened it. */
export async function deleteExpiredRecordings(app: App): Promise<number> {
  const due = await asPlatform(app, (tx) => tx.recording.findMany({
    where: { deletedAt: null, status: { notIn: UNSETTLED }, deleteAfter: { lte: app.now() }, case: { status: { notIn: OPEN_STATUSES } } }, include: { parts: true }, take: 20,
  }));
  for (const r of due) {
    for (const part of r.parts) await deletePieces(app, r, part.id);
    await forTenant(app, r.tenantId, async (tx) => {
      const lines = await tx.transcriptLine.deleteMany({ where: { recordingId: r.id } });
      await forgetText(tx, r.caseId);
      await tx.recordingPart.updateMany({ where: { recordingId: r.id }, data: { status: "DELETED" } });
      await tx.recording.update({ where: { id: r.id }, data: { status: "DELETED", deletedAt: app.now() } });
      await audit(app, tx, { tenantId: r.tenantId, actor: ENGINE, action: "recording.delete", targetType: "recording", targetId: publicId("rec", r.id), caseId: r.caseId, data: { files: r.parts.length, lines: lines.count } });
    });
  }
  return due.length;
}

/** Plain files that nobody came for: from a recorder that was given up on, or one that failed its check. They stay for a day so that an operator can look. */
export async function sweepPlainFiles(app: App): Promise<void> {
  const dir = app.config.recordingsDir;
  if (!dir) return;
  for (const name of await readdir(dir)) {
    const path = join(dir, name);
    const info = await stat(path);
    if (info.isFile() && app.now().getTime() - info.mtimeMs > DAY) await unlink(path);
  }
}

// ---- What was said

export interface SpokenLine {
  speaker: "user" | "officer";
  started_at: Date;
  ended_at: Date;
  text: string;
  confidence?: number;
}
/** Four digits or more, in any of the three scripts, also when spoken in groups: document numbers, dates of birth, codes. */
const NUMBER = /[\d٠-٩۰-۹](?:[\s\-./،,]*[\d٠-٩۰-۹]){3,}/gu;

export async function addTranscript(app: App, tenant: Tenant, call: Call, lines: SpokenLine[]): Promise<void> {
  await forTenant(app, tenant.id, async (tx) => {
    const recording = await tx.recording.findUnique({ where: { tenantId_callId: { tenantId: tenant.id, callId: call.id } } });
    if (!recording?.transcript) throw new ApiError(409, "TRANSCRIPT_NOT_AGREED", "The user did not agree to a transcript.");
    const step = currentUserStep((await loadCase(tx, call.caseId)).steps)?.type ?? null;
    const cipher = cipherFor(app, tenant);
    await tx.transcriptLine.createMany({
      data: lines.map((l) => {
        const id = uuid();
        return { id, tenantId: tenant.id, recordingId: recording.id, speaker: l.speaker, startedAt: l.started_at, endedAt: l.ended_at, textEnc: cipher.text(l.text.replace(NUMBER, "•••"), `line:${id}`), confidence: l.confidence ?? null, stepType: step };
      }),
    });
  });
}

// ---- Reviewers

export async function recordingsOf(tx: Tx, caseId: string): Promise<object[]> {
  const { id } = await loadCase(tx, caseId);
  const rows = await tx.recording.findMany({ where: { caseId: id }, orderBy: { createdAt: "asc" }, include: { call: true, parts: { orderBy: { createdAt: "asc" } }, _count: { select: { lines: true } } } });
  return rows.map((r) => ({
    id: publicId("rec", r.id),
    status: r.call.endedAt && RUNNING.includes(r.status) ? "FINALIZING" : r.status,
    mode: r.mode, transcript: r.transcript, lines: r._count.lines, language: r.call.language,
    started_at: r.createdAt.toISOString(), ended_at: r.call.endedAt?.toISOString() ?? null, delete_after: r.deleteAfter?.toISOString() ?? null,
    parts: r.parts.map((p) => ({ id: publicId("part", p.id), kind: p.kind, status: p.status, error: p.error, started_at: p.startedAt?.toISOString() ?? null, duration_ms: p.durationMs, size_bytes: p.sizeBytes, sha256: p.sha256 })),
  }));
}

/** The reason is on record before anything can be seen or heard. */
export async function openRecording(app: App, tx: Tx, tenant: Tenant, id: string, reason: string, actor: Actor): Promise<{ expires_at: string }> {
  const recording = await tx.recording.findUnique({ where: { id } });
  if (!recording || recording.deletedAt) throw notFound();
  const expiresAt = new Date(app.now().getTime() + VIEW_FOR);
  await tx.recordingAccess.create({ data: { id: uuid(), tenantId: tenant.id, recordingId: id, adminId: actor.id!, reason, expiresAt, createdAt: app.now() } });
  await audit(app, tx, { tenantId: tenant.id, actor, action: "recording.open", targetType: "recording", targetId: publicId("rec", id), caseId: recording.caseId });
  return { expires_at: expiresAt.toISOString() };
}

async function opened(app: App, tx: Tx, id: string, adminId: string): Promise<Recording> {
  const recording = await tx.recording.findUnique({ where: { id }, include: { access: { where: { adminId, expiresAt: { gt: app.now() } }, take: 1 } } });
  if (!recording || recording.deletedAt) throw notFound();
  if (!recording.access.length) throw new ApiError(403, "ACCESS_EXPIRED", "Open the recording again and give a reason.");
  return recording;
}

export async function transcriptOf(app: App, tx: Tx, tenant: Tenant, id: string, adminId: string): Promise<object> {
  await opened(app, tx, id, adminId);
  const cipher = cipherFor(app, tenant);
  const lines = await tx.transcriptLine.findMany({ where: { recordingId: id }, orderBy: [{ startedAt: "asc" }, { id: "asc" }] });
  return { lines: lines.map((l) => ({ id: publicId("line", l.id), speaker: l.speaker, started_at: l.startedAt.toISOString(), ended_at: l.endedAt.toISOString(), text: cipher.readText(l.textEnc, `line:${l.id}`), confidence: l.confidence, step: l.stepType })) };
}

export interface MediaReply {
  stream: Readable;
  type: string;
  size: number;
  /** First and last byte, or null for the whole file. */
  range: [number, number] | null;
}
/** Players ask for the end of the file first and jump around, so only the wanted pieces are fetched and decrypted. */
export async function playPart(app: App, tenant: Tenant, id: string, partId: string, adminId: string, wanted: string | undefined): Promise<MediaReply> {
  const { recording, part } = await forTenant(app, tenant.id, async (tx) => ({ recording: await opened(app, tx, id, adminId), part: await tx.recordingPart.findUnique({ where: { id: partId } }) }));
  if (part?.recordingId !== id || part.status !== "COMPLETED") throw notFound();
  const [size, pieces, key, cipher] = [part.sizeBytes!, part.pieces!, keyOf(recording, partId), cipherFor(app, tenant)];
  const range = readRange(wanted, size);
  const [from, to] = range ?? [0, size - 1];
  async function* bytes(): AsyncGenerator<Buffer> {
    for (let i = Math.floor(from / PIECE); i * PIECE <= to; i++) {
      const piece = cipher.readBytes(await app.storage.get(`${key}/${i}`), sealOf(key, i, pieces));
      yield piece.subarray(Math.max(0, from - i * PIECE), to - i * PIECE + 1);
    }
  }
  return { stream: Readable.from(bytes(), { objectMode: false }), type: part.kind === "FACE" && recording.mode === "video" ? "video/mp4" : "audio/mp4", size, range };
}

/** `bytes=a-b`, `bytes=a-` or `bytes=-n`. Anything else is answered with the whole file, as the standard allows. */
export function readRange(header: string | undefined, size: number): [number, number] | null {
  const m = /^bytes=(\d{0,15})-(\d{0,15})$/.exec(header ?? "");
  if (!m || (!m[1] && !m[2])) return null;
  const from = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]));
  const to = m[1] && m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
  if (from >= size || from > to) throw new ApiError(416, "RANGE_INVALID", "The file does not have this part.");
  return [from, to];
}
