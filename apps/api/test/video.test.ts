import type { Platform } from "@kyc/platform-simulator";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { setCallSettings } from "../src/services/tenants.js";
import { World, type Http, type Person } from "./harness.js";

const EVERY = ["guided", "voice", "video", "hybrid"];
let w: World;
let platform: Platform;
beforeAll(async () => {
  w = await World.start();
  ({ platform } = await w.tenant("alpha"));
});
afterAll(() => w.stop());
beforeEach(async () => {
  w.rooms.down = false;
  w.rooms.faces.clear();
  w.rooms.briefs.clear();
  w.app.config.faces = true;
  w.advance(61_000);
  await setCallSettings(w.app, "alpha", { modes: EVERY, hybridStartsWithVideo: false, fallbackToVoice: true, videoMinutes: 10 });
});

const begin = async (user: string, mode: "voice" | "video" | "hybrid"): Promise<Person> => {
  await platform.requireVerification(user, undefined, mode);
  const person = await w.open((await platform.afterLogin(user))!);
  await person.complete({ until: "DOCUMENT_FRONT" });
  return person;
};
/** Without a mode: the one that the platform asked for. */
const start = async (person: Person, mode?: "chat" | "voice" | "video"): Promise<(method: string, path: string, body?: unknown) => Promise<Http>> => {
  expect((await person.post("/v1/me/call", { consent: true, language: "fa-IR", ...(mode ? { mode } : {}) })).status).toBe(201);
  const { token } = JSON.parse([...w.rooms.briefs.values()].at(-1)!) as { token: string };
  return (method, path, body) => w.http(method, `/v1/officer${path}`, { headers: { authorization: `Bearer ${token}` }, ...(body ? { body } : {}) });
};
const show = (person: Person): Promise<Http> => person.post("/v1/me/call/video", { on: true });
const hide = (person: Person, reason: string): Promise<Http> => person.post("/v1/me/call/video", { on: false, reason });
const row = (user: string) => w.read((tx) => tx.call.findFirstOrThrow({ where: { case: { externalUser: { externalId: user } } }, orderBy: { createdAt: "desc" } }));

describe("who gets a face", () => {
  it("starts with what the case asks for, and lets the user change to what the platform allows", async () => {
    const offer = async (person: Person): Promise<{ start: string; modes: string[]; seconds: number }> => {
      const { call } = (await person.get("/v1/me/verification")).body;
      return { start: call.start, modes: call.modes.map((m: { mode: string }) => m.mode), seconds: call.weak_network_seconds };
    };
    const [voice, video, hybrid] = [await begin("o-voice", "voice"), await begin("o-video", "video"), await begin("o-hybrid", "hybrid")];
    expect(await offer(voice)).toEqual({ start: "voice", modes: ["voice", "video"], seconds: 8 });
    expect(await offer(video)).toEqual({ start: "video", modes: ["voice", "video"], seconds: 8 });
    expect(await offer(hybrid)).toEqual({ start: "voice", modes: ["voice", "video"], seconds: 8 });
    await setCallSettings(w.app, "alpha", { hybridStartsWithVideo: true, weakNetworkSeconds: 5 });
    expect(await offer(hybrid)).toEqual({ start: "video", modes: ["voice", "video"], seconds: 5 });
    // Only what is switched on, but always what the case itself asks for.
    await setCallSettings(w.app, "alpha", { modes: ["guided", "chat", "video"], weakNetworkSeconds: 8 });
    expect(await offer(video)).toEqual({ start: "video", modes: ["chat", "video"], seconds: 8 });
    expect((await video.post("/v1/me/call", { consent: true, language: "fa-IR", mode: "voice" })).status).toBe(409);
    expect((await voice.get("/v1/me/verification")).body.call).toBeNull();
    await setCallSettings(w.app, "alpha", { modes: EVERY });
    await start(voice);
    expect(await show(voice)).toMatchObject({ status: 409, body: { error: { code: "VIDEO_UNAVAILABLE" } } });
    expect((await show(video)).status).toBe(409); // No call is open.
  });
  it("continues by voice, and refuses new video cases, when there is no provider for the face", async () => {
    const person = await begin("no-provider", "video");
    w.app.config.faces = false;
    expect((await person.get("/v1/me/verification")).body.call).toMatchObject({ start: "voice", modes: [{ mode: "voice" }], ready: true });
    expect((await person.post("/v1/me/call", { consent: true, language: "fa-IR", mode: "video" })).status).toBe(409);
    await start(person);
    expect((await show(person)).status).toBe(409);
    const body = { external_user_id: "late", reason_code: "TEST_CASE", workflow_id: "standard_identity_verification", language: "en" };
    expect((await platform.call("POST", "/v1/verification-cases", { ...body, call_mode: "video" })).status).toBe(422);
    expect((await platform.call("POST", "/v1/verification-cases", { ...body, call_mode: "voice" })).status).toBe(201);
  });
  it("refuses settings that make no sense", async () => {
    for (const bad of [{ modes: ["voice"] }, { modes: ["guided", "fax"] }, { videoMinutes: 0 }, { callMinutes: 21 }, { weakNetworkSeconds: 2.5 }]) await expect(setCallSettings(w.app, "alpha", bad)).rejects.toThrow();
  });
});

describe("during a call", () => {
  it("tells the officer which kind of session it is, so that a video call waits for the face before the first word", async () => {
    const kind = async (user: string, mode: "voice" | "video" | "hybrid"): Promise<unknown> => (await (await start(await begin(user, mode)))("GET", "/call")).body.mode;
    expect([await kind("f-voice", "voice"), await kind("f-video", "video"), await kind("f-hybrid", "hybrid")]).toEqual(["voice", "video", "voice"]);
    await setCallSettings(w.app, "alpha", { hybridStartsWithVideo: true });
    expect(await kind("f-hybrid-2", "hybrid")).toBe("video");
    const person = await begin("f-none", "video");
    w.app.config.faces = false;
    expect((await (await start(person))("GET", "/call")).body.mode).toBe("voice");
  });
  it("keeps the provider of the face out of the call's own room", async () => {
    const person = await begin("apart", "video");
    const officer = await start(person);
    expect((await officer("GET", "/call")).body.face).toBeNull();
    expect((await officer("POST", "/face")).status).toBe(409);
    const call = [...w.rooms.briefs.keys()].at(-1)!;
    const shown = await show(person);
    expect(shown).toMatchObject({ status: 201, body: { token: `user-${call}_face_1` } });
    expect((await officer("GET", "/call")).body.face).toEqual({ number: 1, ends_at: new Date(w.time.getTime() + 600_000).toISOString() });
    expect((await officer("POST", "/face")).body).toEqual({ number: 1, room: `${call}_face_1`, url: "wss://rtc.kyc.test", officer_token: `officer-${call}_face_1`, provider_token: `face-${call}_face_1` });
    expect([...w.rooms.faces]).toEqual([`${call}_face_1`]);
  });
  it("changes between voice and video as two sessions, without touching the step", async () => {
    const person = await begin("switch", "hybrid");
    const voice = await start(person);
    const before = [await person.step(), w.rooms.briefs.size];
    const video = await start(person, "video");
    expect((await voice("GET", "/call")).status).toBe(401);
    expect((await show(person)).status).toBe(201);
    expect((await video("GET", "/call")).body).toMatchObject({ mode: "video", face: { number: 1 } });
    w.advance(30_000);
    const again = await start(person, "voice");
    expect((await video("GET", "/call")).status).toBe(401);
    expect((await again("GET", "/call")).body).toMatchObject({ mode: "voice", face: null });
    expect([await person.step(), w.rooms.briefs.size]).toEqual(before);
    expect(w.rooms.faces.size).toBe(0);
    const calls = await w.read((tx) => tx.call.findMany({ where: { case: { externalUser: { externalId: "switch" } } }, orderBy: { createdAt: "asc" } }));
    expect(calls).toMatchObject([{ mode: "voice", endReason: "REPLACED" }, { mode: "video", endReason: "REPLACED", faceSince: null, faceSeconds: 30 }, { mode: "voice", endedAt: null }]);
  });
  it("shows the face again after the connection was too weak for it, and takes no wish to hide it", async () => {
    const person = await begin("fixed", "video");
    const officer = await start(person);
    for (const number of [1, 2]) {
      expect((await show(person)).status).toBe(201);
      expect((await officer("GET", "/call")).body.face.number).toBe(number);
      w.advance(30_000);
      // Someone who wants no face changes to a voice call.
      expect((await hide(person, "USER")).status).toBe(400);
      expect((await hide(person, "NETWORK")).status).toBe(204);
      expect((await officer("GET", "/call")).body.face).toBeNull();
    }
    expect(await row("fixed")).toMatchObject({ endedAt: null, faceSince: null, faceSeconds: 60 });
  });
  it("goes on by voice when the face fails, or ends the call if the platform wants that", async () => {
    const person = await begin("fails", "video");
    let officer = await start(person);
    await show(person);
    // A late report about an older face changes nothing.
    expect((await officer("POST", "/face/ended", { number: 7, reason: "PROVIDER_FAILURE" })).status).toBe(204);
    expect((await officer("GET", "/call")).body.face.number).toBe(1);
    expect((await officer("POST", "/face/ended", { number: 1, reason: "PROVIDER_FAILURE" })).status).toBe(204);
    expect((await officer("GET", "/call")).body).toMatchObject({ face: null, open: true });

    await setCallSettings(w.app, "alpha", { fallbackToVoice: false });
    w.advance(1000);
    officer = await start(person);
    await show(person);
    await officer("POST", "/face/ended", { number: 1, reason: "PROVIDER_FAILURE" });
    expect((await officer("GET", "/call")).status).toBe(401);
    expect(await row("fails")).toMatchObject({ status: "ENDED", endReason: "PROVIDER_FAILURE" });
    expect(w.rooms.briefs.size + w.rooms.faces.size).toBe(0);
    expect((await person.step()).type).toBe("DOCUMENT_FRONT");
  });
  it("keeps the call when the media server cannot open the face's room", async () => {
    const person = await begin("no-room", "video");
    const officer = await start(person);
    w.rooms.down = true;
    expect(await show(person)).toMatchObject({ status: 503, body: { error: { code: "VIDEO_UNAVAILABLE" } } });
    expect((await officer("GET", "/call")).body).toMatchObject({ face: null, open: true });
  });
  it("stops the video, not the call, when its minutes are used up", async () => {
    await setCallSettings(w.app, "alpha", { videoMinutes: 2 });
    const person = await begin("minutes", "video");
    const officer = await start(person);
    await show(person);
    w.advance(90_000);
    await hide(person, "NETWORK");
    await setCallSettings(w.app, "alpha", { fallbackToVoice: false });
    await show(person);
    expect((await officer("GET", "/call")).body.face).toEqual({ number: 2, ends_at: new Date(w.time.getTime() + 30_000).toISOString() });
    w.advance(30_000);
    await officer("POST", "/face/ended", { number: 2, reason: "TIME_LIMIT" });
    expect((await officer("GET", "/call")).status).toBe(200);
    expect(await show(person)).toMatchObject({ status: 409, body: { error: { code: "VIDEO_LIMIT" } } });
  });
  it("closes the face's room with the call", async () => {
    const person = await begin("together", "video");
    await start(person);
    await show(person);
    w.advance(10_000);
    await person.post("/v1/me/call/end");
    expect(w.rooms.faces.size).toBe(0);
    expect(await row("together")).toMatchObject({ status: "ENDED", faceSince: null, faceSeconds: 10 });
  });
});
