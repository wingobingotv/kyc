import { randomBytes } from "node:crypto";
import { mkdtempSync, readdirSync, readFileSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Platform } from "@kyc/platform-simulator";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Tenant } from "../src/gen/client.js";
import { endStaleCalls, followRecordings } from "../src/services/calls.js";
import { deleteExpiredRecordings, PIECE, readRange, saveRecordings, sweepPlainFiles } from "../src/services/recordings.js";
import { setCallSettings, setRecordingSettings } from "../src/services/tenants.js";
import { deleteExpiredEvidence } from "../src/services/worker.js";
import { World, type Http, type Person } from "./harness.js";

const DAY = 86_400_000;
let w: World;
let platform: Platform;
let tenant: Tenant;
let dir: string;
let reviewer: Person;

beforeAll(async () => {
  w = await World.start();
  dir = mkdtempSync(join(tmpdir(), "kyc-recordings-"));
  ({ platform, tenant } = await w.tenant("alpha"));
  await setCallSettings(w.app, "alpha", { modes: ["guided", "voice", "video", "hybrid"] });
});
afterAll(() => w.stop());
beforeEach(async () => {
  w.app.config.recordingsDir = dir;
  w.rooms.down = w.rooms.recorderDown = false;
  w.rooms.briefs.clear();
  w.rooms.faces.clear();
  w.rooms.recorders.clear();
  w.advance(61_000);
  // Calls of earlier tests are over, so that their recorders do not start again in this one.
  await w.read((tx) => tx.call.updateMany({ where: { status: { in: ["STARTING", "ACTIVE"] } }, data: { status: "ENDED", endedAt: w.time } }));
  await followRecordings(w.app);
  await setRecordingSettings(w.app, "alpha", { mode: "video", required: false, transcript: true, retentionDays: 90 });
  reviewer = await w.admin(tenant, "REVIEWER", `r${w.time.getTime()}@alpha.test`);
});

// ---- A small but real MP4: the boxes a player and our own check look at, around random bytes.
const box = (type: string, ...body: Buffer[]): Buffer => {
  const data = Buffer.concat(body);
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length + 8);
  head.write(type, 4, "latin1");
  return Buffer.concat([head, data]);
};
function mp4(durationMs: number, tracks: ("soun" | "vide")[], bytes = 1000): Buffer {
  const header = Buffer.alloc(100);
  header.writeUInt32BE(1000, 12);
  header.writeUInt32BE(durationMs, 16);
  const track = (kind: string): Buffer => box("trak", box("mdia", box("hdlr", Buffer.alloc(8), Buffer.from(kind), Buffer.alloc(13))));
  return Buffer.concat([box("ftyp", Buffer.from("isom\0\0\0\0")), box("mdat", randomBytes(bytes)), box("moov", box("mvhd", header), ...tracks.map(track))]);
}

/** What is recorded of the session that the platform asked for. */
const offer = async (person: Person): Promise<{ terms: string } | null> => {
  const { call } = (await person.get("/v1/me/verification")).body as { call: { start: string; modes: { mode: string; recording: { terms: string } | null }[] } | null };
  return call?.modes.find((m) => m.mode === call.start)?.recording ?? null;
};
async function begin(user: string, mode: "voice" | "video" | "hybrid" = "voice"): Promise<Person> {
  await platform.requireVerification(user, undefined, mode);
  const person = await w.open((await platform.afterLogin(user))!);
  await person.complete({ until: "DOCUMENT_FRONT" });
  return person;
}
type Officer = (method: string, path: string, body?: unknown) => Promise<Http>;
const officer = (): Officer => {
  const { token } = JSON.parse([...w.rooms.briefs.values()].at(-1)!) as { token: string };
  return (method, path, body) => w.http(method, `/v1/officer${path}`, { headers: { authorization: `Bearer ${token}` }, ...(body ? { body } : {}) });
};
/** A recorded call that has begun. */
async function record(user: string, mode: "voice" | "video" | "hybrid" = "voice"): Promise<{ person: Person; officer: Officer }> {
  const person = await begin(user, mode);
  expect((await person.post("/v1/me/call", { consent: true, language: "fa-IR", recording: (await offer(person))!.terms })).status).toBe(201);
  await officer()("POST", "/call/joined");
  await followRecordings(w.app);
  w.advance(1000);
  return { person, officer: officer() };
}
const row = (user: string) => w.read((tx) => tx.recording.findFirst({ where: { case: { externalUser: { externalId: user } } }, orderBy: { createdAt: "desc" }, include: { parts: { orderBy: { createdAt: "asc" } }, call: true, lines: true } }));
const consents = (user: string) => w.read((tx) => tx.consent.findMany({ where: { kind: "CALL_RECORDING", case: { externalUser: { externalId: user } } }, orderBy: { createdAt: "asc" } }));
const recorder = (n: number) => [...w.rooms.recorders.values()][n]!;
/** What Egress does at the end: writes the file to the shared folder, then says so. */
function finishFile(n: number, durationMs = 60_000, options: { bytes?: number; tracks?: ("soun" | "vide")[]; change?: (file: Buffer) => Buffer } = {}): Buffer {
  const r = recorder(n);
  const file = mp4(durationMs, options.tracks ?? (r.order.source === "face" ? ["vide", "soun"] : ["soun"]), options.bytes);
  writeFileSync(r.order.file, options.change ? options.change(file) : file);
  Object.assign(r, { state: "done", startedAt: new Date(w.time.getTime() - durationMs), durationMs, sizeBytes: file.length, inRoom: false });
  return file;
}
async function work(): Promise<void> {
  await followRecordings(w.app);
  await saveRecordings(w.app);
  await followRecordings(w.app);
}
const caseOf = async (user: string): Promise<string> => (await platform.call<{ case_id: string }>("GET", `/v1/external-users/${user}/active-verification-case`)).body.case_id;
const listed = async (user: string, who = reviewer): Promise<Http> => who.get(`/v1/verification-cases/${await caseOf(user)}/recordings`);
const range = (person: Person, path: string, value?: string): Promise<Http> => w.http("GET", path, { cookie: person.cookie, ...(value ? { headers: { range: value } } : {}) });

describe("before anything is recorded", () => {
  it("offers what the platform chose, and nothing without a recorder", async () => {
    const voice = await begin("offer", "voice");
    expect(await offer(voice)).toEqual({ terms: "audio+text;90d", video: false, required: false, transcript: true, days: 90 });
    expect(await offer(await begin("offer-video", "video"))).toEqual({ terms: "video+text;90d", video: true, required: false, transcript: true, days: 90 });
    // The picture is recorded only in a session that has one, and of a chat there is nothing to record.
    await setCallSettings(w.app, "alpha", { modes: ["guided", "chat", "voice", "video", "hybrid"] });
    expect((await voice.get("/v1/me/verification")).body.call.modes).toMatchObject([{ mode: "chat", recording: null }, { mode: "voice", recording: { terms: "audio+text;90d" } }, { mode: "video", recording: { terms: "video+text;90d" } }]);
    await setRecordingSettings(w.app, "alpha", { required: true });
    expect((await voice.get("/v1/me/verification")).body.call.modes.map((m: { mode: string }) => m.mode)).toEqual(["voice", "video"]);
    await setRecordingSettings(w.app, "alpha", { required: false });
    await setCallSettings(w.app, "alpha", { modes: ["guided", "voice", "video", "hybrid"] });
    w.app.config.recordingsDir = null;
    expect(await offer(voice)).toBeNull();
    w.app.config.recordingsDir = dir;
    await setRecordingSettings(w.app, "alpha", { mode: "off" });
    expect(await offer(voice)).toBeNull();
  });
  it("is off for a new platform, and for a single case when the platform says so", async () => {
    await w.tenant("fresh");
    expect((await w.read((tx) => tx.recordingSettings.findFirstOrThrow({ where: { tenant: { slug: "fresh" } } }))).mode).toBe("off");
    const body = { external_user_id: "spared", reason_code: "TEST_CASE", workflow_id: "standard_identity_verification", language: "en", call_mode: "voice", record_calls: false };
    expect((await platform.call("POST", "/v1/verification-cases", body)).status).toBe(201);
    const person = await begin("spared-too");
    expect(await offer(person)).not.toBeNull();
    const spared = await w.read((tx) => tx.case.findFirstOrThrow({ where: { externalUser: { externalId: "spared" } } }));
    await w.read((tx) => tx.case.updateMany({ where: { externalUser: { externalId: "spared-too" } }, data: { recordCalls: spared.recordCalls } }));
    expect(await offer(person)).toBeNull();
  });
  it("starts no recorder when the user does not agree, and writes down that they did not", async () => {
    const person = await begin("no");
    for (const extra of [{}, { recording: null }]) expect((await person.post("/v1/me/call", { consent: true, language: "en", ...extra })).status).toBe(201);
    expect(w.rooms.recorders.size).toBe(0);
    expect(await row("no")).toBeNull();
    expect((await consents("no")).map((c) => c.accepted)).toEqual([false, false]);
    const view = (await officer()("GET", "/call")).body;
    expect(view).toMatchObject({ recorded: false, transcript: false });
    const line = { speaker: "user", started_at: w.time.toISOString(), ended_at: w.time.toISOString(), text: "hello" };
    expect(await officer()("POST", "/transcript", { lines: [line] })).toMatchObject({ status: 409, body: { error: { code: "TRANSCRIPT_NOT_AGREED" } } });
  });
  it("has the consent on record before the recorder starts", async () => {
    const person = await begin("order");
    let before = 0;
    const start = w.rooms.record.bind(w.rooms);
    w.rooms.record = async (room, order) => {
      before = (await consents("order")).filter((c) => c.accepted).length;
      return start(room, order);
    };
    await person.post("/v1/me/call", { consent: true, language: "fa-IR", recording: "audio+text;90d" });
    w.rooms.record = start;
    expect(before).toBe(1);
    expect((await consents("order"))[0]).toMatchObject({ language: "fa-IR", textVersion: expect.stringMatching(/\/audio\+text;90d$/) });
    expect(recorder(0).order).toMatchObject({ source: "call" });
  });
  it("does not take an answer to a question that has changed", async () => {
    const person = await begin("changed");
    await setRecordingSettings(w.app, "alpha", { retentionDays: 365 });
    expect(await person.post("/v1/me/call", { consent: true, language: "en", recording: "audio+text;90d" })).toMatchObject({ status: 409, body: { error: { code: "RECORDING_CHANGED" } } });
    expect(w.rooms.recorders.size + w.rooms.briefs.size).toBe(0);
  });
  it("has no call without a recording where one is required, and the steps go on", async () => {
    await setRecordingSettings(w.app, "alpha", { required: true });
    const person = await begin("required");
    expect(await person.post("/v1/me/call", { consent: true, language: "en" })).toMatchObject({ status: 409, body: { error: { code: "RECORDING_REQUIRED" } } });
    w.rooms.recorderDown = true;
    expect((await person.post("/v1/me/call", { consent: true, language: "en", recording: (await offer(person))!.terms })).status).toBe(503);
    expect(w.rooms.briefs.size).toBe(0);
    w.app.config.recordingsDir = null;
    expect((await person.get("/v1/me/verification")).body.call).toBeNull();
    await person.complete({ until: "DOCUMENT_BACK" });
    expect((await person.step()).type).toBe("DOCUMENT_BACK");
  });
  it("refuses settings that make no sense", async () => {
    for (const bad of [{ mode: "all" }, { quality: "8k" }, { retentionDays: 0 }, { retentionDays: 4000 }, { retentionDays: 1.5 }, { mode: "off", required: true }]) await expect(setRecordingSettings(w.app, "alpha", bad)).rejects.toThrow();
    expect(await setRecordingSettings(w.app, "alpha", { mode: "off" })).toMatchObject({ required: false, transcript: false });
  });
});

describe("a recording", () => {
  it("is encrypted, stored, read back, and only then complete", async () => {
    const { person } = await record("whole");
    expect(await row("whole")).toMatchObject({ status: "RECORDING", parts: [{ status: "RECORDING", kind: "CALL" }] });
    w.advance(60_000);
    await person.post("/v1/me/call/end");
    const file = finishFile(0, 60_000, { bytes: 2 * PIECE + 5000 });
    await followRecordings(w.app);
    expect((await listed("whole")).body[0]).toMatchObject({ status: "FINALIZING", parts: [{ status: "FINALIZING", sha256: null }] });
    await work();
    const saved = (await row("whole"))!;
    expect(saved).toMatchObject({ status: "COMPLETED", parts: [{ status: "COMPLETED", pieces: 3, durationMs: 60_000, sizeBytes: file.length }] });
    const pieces = [...w.storage.objects].filter(([key]) => key.startsWith(`tenant/${tenant.id}/cases/${saved.caseId}/recordings/`));
    expect(pieces).toHaveLength(3);
    expect(Buffer.concat(pieces.map(([, data]) => data)).includes(file.subarray(100, 132))).toBe(false);
    // The plain file is gone from the folder it was written to.
    expect(readdirSync(dir)).not.toContain(recorder(0).order.file.split("/").at(-1));
    const events: { type: string; data: object }[] = [];
    w.webhook = async (_h, _p, body) => {
      events.push(JSON.parse(body.toString()) as (typeof events)[number]);
      return 200;
    };
    await w.work();
    expect(events.find((e) => e.type === "recording.completed")?.data).toMatchObject({ external_user_id: "whole", status: "IN_PROGRESS", recording_status: "COMPLETED" });
  });
  it("survives a browser that crashes: the recorder is not in the browser", async () => {
    const { officer: call } = await record("crash");
    // No goodbye and no request from the page ever again. The officer notices and leaves.
    w.advance(45_000);
    await followRecordings(w.app);
    expect(recorder(0)).toMatchObject({ stopped: false, inRoom: true });
    await call("POST", "/call/left", { reason: "USER_LEFT" });
    finishFile(0, 45_000);
    await work();
    expect(await row("crash")).toMatchObject({ status: "COMPLETED", call: { endReason: "USER_LEFT" } });
  });
  it("also survives an officer that crashes", async () => {
    await record("officer-crash");
    w.advance(21 * 60_000);
    await endStaleCalls(w.app);
    finishFile(0, 20 * 60_000);
    await work();
    expect(await row("officer-crash")).toMatchObject({ status: "COMPLETED", call: { endReason: "TIME_LIMIT" } });
  });
  it("has the face in a file of its own, for each time it was shown", async () => {
    const { person } = await record("face", "video");
    for (let i = 0; i < 2; i++) {
      await person.post("/v1/me/call/video", { on: true });
      await followRecordings(w.app);
      w.advance(20_000);
      await person.post("/v1/me/call/video", { on: false, reason: "NETWORK" });
      finishFile(i + 1, 20_000);
    }
    expect([1, 2].map((n) => [recorder(n).order.source, recorder(n).room.slice(-7)])).toEqual([["face", "_face_1"], ["face", "_face_2"]]);
    await person.post("/v1/me/call/end");
    finishFile(0, 40_000);
    await work();
    expect(await row("face")).toMatchObject({ status: "COMPLETED", mode: "video", parts: [{ kind: "CALL" }, { kind: "FACE" }, { kind: "FACE" }] });
  });
  it("records only the sound of the face when the platform wants no picture", async () => {
    await setRecordingSettings(w.app, "alpha", { mode: "audio" });
    const { person } = await record("sound", "video");
    await person.post("/v1/me/call/video", { on: true });
    expect(recorder(1).order.source).toBe("face-sound");
  });
});

describe("when recording fails", () => {
  it("starts again, keeps what it had, and does not call the result complete", async () => {
    const { person } = await record("again");
    // The recorder died without a word: it says it is running, and is not in the room any more.
    recorder(0).inRoom = false;
    await followRecordings(w.app);
    expect(w.rooms.recorders.size).toBe(1);
    await followRecordings(w.app);
    expect(w.rooms.recorders.size).toBe(2);
    expect((await row("again"))!.call.status).toBe("ACTIVE");
    await followRecordings(w.app);
    await person.post("/v1/me/call/end");
    finishFile(1);
    await work();
    expect(await row("again")).toMatchObject({ status: "PARTIAL", parts: [{ status: "FAILED", error: "RECORDER_LOST" }, { status: "COMPLETED" }] });
  });
  it("tries three times, and the call goes on without a recording", async () => {
    const { person } = await record("three");
    for (let i = 0; i < 3; i++) {
      recorder(i).state = "failed";
      await followRecordings(w.app);
    }
    expect(w.rooms.recorders.size).toBe(3);
    expect((await row("three"))!.call.status).toBe("ACTIVE");
    await person.post("/v1/me/call/end");
    await work();
    const row3 = (await row("three"))!;
    expect(row3.status).toBe("FAILED");
    // A technical failure changes nothing about the person's case.
    expect((await person.step()).type).toBe("DOCUMENT_FRONT");
    expect(await w.read((tx) => tx.outboxEvent.count({ where: { type: "recording.failed", caseId: row3.caseId } }))).toBe(1);
  });
  it("ends the call where a recording is required", async () => {
    await setRecordingSettings(w.app, "alpha", { required: true });
    const { person } = await record("must");
    for (let i = 0; i < 3; i++) {
      expect((await row("must"))!.call.status).toBe("ACTIVE");
      recorder(i).state = "failed";
      await followRecordings(w.app);
    }
    expect((await row("must"))!.call).toMatchObject({ status: "FAILED", endReason: "RECORDING_FAILURE" });
    expect(w.rooms.briefs.size).toBe(0);
    expect((await person.step()).type).toBe("DOCUMENT_FRONT");
  });
  it("tries again when the recorder was down at the start", async () => {
    const person = await begin("late");
    w.rooms.recorderDown = true;
    expect((await person.post("/v1/me/call", { consent: true, language: "en", recording: (await offer(person))!.terms })).status).toBe(201);
    w.rooms.recorderDown = false;
    await followRecordings(w.app);
    expect(w.rooms.recorders.size).toBe(0);
    w.advance(16_000);
    await followRecordings(w.app);
    expect(w.rooms.recorders.size).toBe(1);
  });
  it("gives up on a recorder that never comes to an end", async () => {
    const { person } = await record("stuck");
    await person.post("/v1/me/call/end");
    await followRecordings(w.app);
    expect((await row("stuck"))!.parts[0]!.status).toBe("RECORDING");
    w.advance(11 * 60_000);
    await followRecordings(w.app);
    expect(await row("stuck")).toMatchObject({ status: "FAILED", parts: [{ error: "NOT_FINISHED" }] });
    expect(recorder(0).stopped).toBe(true);
  });
  it("waits while the media server does not answer", async () => {
    await record("silent");
    const ask = w.rooms.recorder.bind(w.rooms);
    w.rooms.recorder = async () => Promise.reject(new Error("down"));
    await followRecordings(w.app);
    w.rooms.recorder = ask;
    expect((await row("silent"))!.parts).toMatchObject([{ status: "RECORDING" }]);
  });

  const bad: [string, Parameters<typeof finishFile>[2], string][] = [
    ["cut off", { change: (f) => Buffer.concat([f.subarray(0, 500), Buffer.alloc(f.length - 500)]) }, "FILE_DAMAGED"],
    ["shorter than the recorder said", { change: (f) => f.subarray(0, -1) }, "SIZE_MISMATCH"],
    ["without sound", { tracks: ["vide"] }, "FILE_DAMAGED"],
    ["not a recording", { change: (f) => randomBytes(f.length) }, "FILE_DAMAGED"],
  ];
  it.each(bad)("does not accept a file that is %s", async (name, options, error) => {
    const { person } = await record(`bad ${name}`);
    await person.post("/v1/me/call/end");
    finishFile(0, 60_000, options);
    await work();
    expect(await row(`bad ${name}`)).toMatchObject({ status: "FAILED", parts: [{ status: "FAILED", error, sha256: null }] });
    expect([...w.storage.objects.keys()].some((k) => k.includes((/([\w-]+)\.mp4$/.exec(recorder(0).order.file))![1]!))).toBe(false);
  });
  it("does not accept a file that is much shorter than what was recorded, or missing", async () => {
    const { person } = await record("short");
    await person.post("/v1/me/call/end");
    finishFile(0, 60_000);
    recorder(0).durationMs = 300_000;
    await work();
    expect((await row("short"))!.parts[0]!.error).toBe("DURATION_MISMATCH");
    const other = await record("missing");
    await other.person.post("/v1/me/call/end");
    Object.assign(recorder(1), { state: "done", startedAt: w.time, durationMs: 1000, sizeBytes: 5 });
    await work();
    expect((await row("missing"))!.parts[0]!.error).toBe("FILE_MISSING");
  });
  it("keeps the file while the storage is down, and stores it later", async () => {
    const { person } = await record("storage");
    await person.post("/v1/me/call/end");
    finishFile(0);
    const put = w.storage.put.bind(w.storage);
    w.storage.put = async () => Promise.reject(new Error("down"));
    await work();
    expect(await row("storage")).toMatchObject({ status: "RECORDING", parts: [{ status: "FINALIZING", error: "STORAGE_FAILED" }] });
    expect(readFileSync(recorder(0).order.file).length).toBeGreaterThan(0);
    w.storage.put = put;
    await work();
    expect((await row("storage"))!.parts[0]!.status).toBe("FINALIZING");
    w.advance(11_000);
    await work();
    expect(await row("storage")).toMatchObject({ status: "COMPLETED", parts: [{ error: null }] });
  });
  it("notices a storage that returns something else than it was given", async () => {
    const { person } = await record("liar");
    await person.post("/v1/me/call/end");
    finishFile(0);
    const get = w.storage.get.bind(w.storage);
    w.storage.get = async (key) => {
      const data = Buffer.from(await get(key));
      data[data.length - 1]! ^= 1;
      return data;
    };
    await work();
    w.storage.get = get;
    expect((await row("liar"))!.parts[0]).toMatchObject({ status: "FINALIZING", error: "STORAGE_FAILED" });
  });
});

describe("the transcript", () => {
  it("is told of truthfully when the user asks", async () => {
    const ask = async (call: Officer): Promise<string> => (await call("POST", "/tools", { tool: "explain", topic: "privacy" })).body.text as string;
    const { person, officer: call } = await record("asks");
    expect(await ask(call)).toContain("is recorded and written down. That is kept for 90 days");
    await person.post("/v1/me/call", { consent: true, language: "en" });
    expect(await ask(officer())).toContain("This call is not recorded.");
  });
  const at = (ms: number): string => new Date(w.time.getTime() + ms).toISOString();
  it("is encrypted, in order, and without long numbers", async () => {
    const { officer: call } = await record("words");
    const lines = [
      { speaker: "user", started_at: at(5000), ended_at: at(7000), text: "کد ملی من ۰۱۲۳ ۴۵۶ ۷۸۹ است و ۲ برادر دارم", confidence: 0.91 },
      { speaker: "officer", started_at: at(1000), ended_at: at(4000), text: "سلام" },
    ];
    expect((await call("POST", "/transcript", { lines })).status).toBe(204);
    const saved = (await row("words"))!;
    expect(saved.lines).toHaveLength(2);
    expect(Buffer.from(saved.lines[0]!.textEnc).includes(Buffer.from("برادر"))).toBe(false);
    const path = `/v1/recordings/${(await listed("words")).body[0].id}`;
    await reviewer.post(`${path}/access`, { reason: "Case review" });
    expect((await reviewer.get(`${path}/transcript`)).body.lines).toEqual([
      { id: expect.stringMatching(/^line_/), ...lines[1], confidence: null, step: "DOCUMENT_FRONT" },
      { id: expect.stringMatching(/^line_/), ...lines[0], text: "کد ملی من ••• است و ۲ برادر دارم", step: "DOCUMENT_FRONT" },
    ]);
  });
  it("refuses lines that make no sense", async () => {
    const { officer: call } = await record("nonsense");
    const good = { speaker: "user", started_at: at(0), ended_at: at(1), text: "x" };
    for (const bad of [[], [{ ...good, speaker: "admin" }], [{ ...good, ended_at: at(-1) }], [{ ...good, text: "" }], [{ ...good, confidence: 2 }]]) expect((await call("POST", "/transcript", { lines: bad })).status).toBe(400);
  });
});

describe("who can watch", () => {
  async function finished(user: string, bytes?: number): Promise<{ file: Buffer; path: string; part: string }> {
    const { person } = await record(user);
    await person.post("/v1/me/call/end");
    const file = finishFile(w.rooms.recorders.size - 1, 60_000, { bytes });
    await work();
    const { id, parts } = (await listed(user)).body[0];
    return { file, path: `/v1/recordings/${id}`, part: `/v1/recordings/${id}/parts/${parts[0].id}` };
  }
  it("plays any part of the file, after a reason has been given", async () => {
    const { file, path, part } = await finished("play", 2 * PIECE);
    expect(await reviewer.get(part)).toMatchObject({ status: 403, body: { error: { code: "ACCESS_EXPIRED" } } });
    expect((await reviewer.post(`${path}/access`, { reason: "no" })).status).toBe(400);
    expect((await reviewer.post(`${path}/access`, { reason: "Case review" })).status).toBe(201);
    const whole = await range(reviewer, part);
    expect(whole).toMatchObject({ status: 200, headers: { "accept-ranges": "bytes", "content-type": "audio/mp4", "content-length": file.length } });
    expect(whole.raw.equals(file)).toBe(true);
    for (const [header, from, to] of [["bytes=0-99", 0, 99], [`bytes=${PIECE - 10}-${PIECE + 10}`, PIECE - 10, PIECE + 10], ["bytes=-50", file.length - 50, file.length - 1], [`bytes=${file.length - 5}-`, file.length - 5, file.length - 1]] as const) {
      const res = await range(reviewer, part, header);
      expect(res).toMatchObject({ status: 206, headers: { "content-range": `bytes ${from}-${to}/${file.length}`, "content-length": to - from + 1, "cache-control": "no-store" } });
      expect(res.raw.equals(file.subarray(from, to + 1))).toBe(true);
    }
    expect((await range(reviewer, part, `bytes=${file.length}-`)).status).toBe(416);
    const entries = await w.read((tx) => tx.auditEvent.findMany({ where: { action: "recording.open" } }));
    expect(entries.at(-1)).toMatchObject({ actorType: "admin" });
    expect((await w.read((tx) => tx.recordingAccess.findMany({ orderBy: { createdAt: "desc" }, take: 1 })))[0]!.reason).toBe("Case review");
  });
  it("closes again after half an hour, and is open for nobody else", async () => {
    const { path, part } = await finished("closed");
    await reviewer.post(`${path}/access`, { reason: "Case review" });
    const colleague = await w.admin(tenant, "SENIOR_REVIEWER", `s${w.time.getTime()}@alpha.test`);
    for (const url of [part, `${path}/transcript`]) {
      expect((await reviewer.get(url)).status).toBe(200);
      expect((await colleague.get(url)).status).toBe(403);
    }
    w.advance(31 * 60_000);
    expect((await reviewer.get(part)).status).toBe(403);
  });
  it("refuses other roles, other platforms, the user and the platform itself", async () => {
    const { path, part } = await finished("private");
    const keeper = await w.admin(tenant, "TENANT_ADMIN", `t${w.time.getTime()}@alpha.test`);
    const slug = `beta${w.time.getTime()}`;
    const stranger = await w.admin((await w.tenant(slug)).tenant, "REVIEWER");
    const list = `/v1/verification-cases/${await caseOf("private")}/recordings`;
    for (const url of [list, part, `${path}/transcript`]) {
      expect((await keeper.get(url)).status).toBe(403);
      expect((await stranger.get(url)).status).toBe(404);
      expect((await w.http("GET", url)).status).toBe(401);
      expect((await platform.call("GET", url)).status).toBe(401);
    }
    expect((await stranger.post(`${path}/access`, { reason: "Case review" })).status).toBe(404);
  });
  it("breaks off when a stored piece was changed or swapped", async () => {
    const { path, part } = await finished("tampered", 2 * PIECE);
    await reviewer.post(`${path}/access`, { reason: "Case review" });
    const keys = [...w.storage.objects.keys()].filter((k) => k.includes("/recordings/")).slice(-3);
    const [first, second] = [w.storage.objects.get(keys[0]!)!, w.storage.objects.get(keys[1]!)!];
    w.storage.objects.set(keys[0]!, second);
    w.storage.objects.set(keys[1]!, first);
    await expect(range(reviewer, part, "bytes=0-9")).rejects.toThrow();
  });
  it("reads ranges as players send them", () => {
    expect([readRange(undefined, 10), readRange("bytes=2-4,6-8", 10), readRange("items=1-2", 10)]).toEqual([null, null, null]);
    expect([readRange("bytes=0-", 10), readRange("bytes=5-99", 10), readRange("bytes=-99", 10)]).toEqual([[0, 9], [5, 9], [0, 9]]);
    for (const bad of ["bytes=10-", "bytes=5-4", "bytes=-0"]) expect(() => readRange(bad, 10)).toThrow();
  });
});

describe("how long it is kept", () => {
  it("deletes the files and the words when the time the user was told has passed", async () => {
    await setRecordingSettings(w.app, "alpha", { retentionDays: 10 });
    const { person, officer: call } = await record("kept");
    await call("POST", "/transcript", { lines: [{ speaker: "user", started_at: w.time.toISOString(), ended_at: w.time.toISOString(), text: "hello" }] });
    await person.post("/v1/me/call/end");
    finishFile(0);
    await work();
    // A change of the settings does not reach back.
    await setRecordingSettings(w.app, "alpha", { retentionDays: 3650 });
    const caseId = await caseOf("kept");
    const { version } = await w.read((tx) => tx.case.findFirstOrThrow({ where: { externalUser: { externalId: "kept" } } }));
    w.advance(40 * DAY);
    expect(await deleteExpiredRecordings(w.app)).toBe(0); // The case is still open.
    expect((await platform.call("POST", `/v1/verification-cases/${caseId}/cancel`, { expected_version: version, reason_code: "TEST_OVER" })).status).toBe(200);
    w.advance(9 * DAY);
    expect(await deleteExpiredRecordings(w.app)).toBe(0);
    w.advance(DAY);
    expect(await deleteExpiredRecordings(w.app)).toBe(1);
    await deleteExpiredEvidence(w.app);
    const gone = (await row("kept"))!;
    expect(gone).toMatchObject({ status: "DELETED", lines: [], parts: [{ status: "DELETED", sha256: expect.any(String) }] });
    expect([...w.storage.objects.keys()].filter((k) => k.includes(gone.caseId))).toEqual([]);
    reviewer = await w.admin(tenant, "REVIEWER", `late${w.time.getTime()}@alpha.test`);
    expect((await reviewer.post(`/v1/recordings/rec_${gone.id.replaceAll("-", "")}/access`, { reason: "Case review" })).status).toBe(404);
    expect(await w.read((tx) => tx.auditEvent.count({ where: { action: "recording.delete", caseId: gone.caseId } }))).toBe(1);
  });
  it("removes plain files that nobody came for after a day", async () => {
    const [old, fresh] = [join(dir, "old.mp4"), join(dir, "fresh.mp4")];
    for (const f of [old, fresh]) writeFileSync(f, "x");
    const day = (n: number): Date => new Date(w.time.getTime() - n * DAY);
    utimesSync(old, day(2), day(2));
    utimesSync(fresh, day(0.5), day(0.5));
    await sweepPlainFiles(w.app);
    expect(readdirSync(dir)).toContain("fresh.mp4");
    expect(readdirSync(dir)).not.toContain("old.mp4");
  });
});
