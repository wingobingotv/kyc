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
const start = async (person: Person): Promise<(method: string, path: string, body?: unknown) => Promise<Http>> => {
  expect((await person.post("/v1/me/call", { consent: true, language: "fa-IR" })).status).toBe(201);
  const { token } = JSON.parse([...w.rooms.briefs.values()].at(-1)!) as { token: string };
  return (method, path, body) => w.http(method, `/v1/officer${path}`, { headers: { authorization: `Bearer ${token}` }, ...(body ? { body } : {}) });
};
const show = (person: Person): Promise<Http> => person.post("/v1/me/call/video", { on: true });
const hide = (person: Person, reason: string): Promise<Http> => person.post("/v1/me/call/video", { on: false, reason });
const row = (user: string) => w.read((tx) => tx.call.findFirstOrThrow({ where: { case: { externalUser: { externalId: user } } }, orderBy: { createdAt: "desc" } }));

describe("who gets a face", () => {
  it("offers it by the mode of the case and the settings of the platform", async () => {
    const offer = async (person: Person): Promise<unknown> => (await person.get("/v1/me/verification")).body.call_video;
    const [voice, video, hybrid] = [await begin("o-voice", "voice"), await begin("o-video", "video"), await begin("o-hybrid", "hybrid")];
    expect(await offer(voice)).toBeNull();
    expect(await offer(video)).toEqual({ from_start: true, optional: false, weak_network_seconds: 8 });
    expect(await offer(hybrid)).toEqual({ from_start: false, optional: true, weak_network_seconds: 8 });
    await setCallSettings(w.app, "alpha", { hybridStartsWithVideo: true, weakNetworkSeconds: 5 });
    expect(await offer(hybrid)).toEqual({ from_start: true, optional: true, weak_network_seconds: 5 });
    await setCallSettings(w.app, "alpha", { weakNetworkSeconds: 8 });
    await start(voice);
    expect(await show(voice)).toMatchObject({ status: 409, body: { error: { code: "VIDEO_UNAVAILABLE" } } });
    expect((await show(video)).status).toBe(409); // No call is open.
  });
  it("continues by voice, and refuses new video cases, when there is no provider for the face", async () => {
    const person = await begin("no-provider", "video");
    w.app.config.faces = false;
    expect((await person.get("/v1/me/verification")).body).toMatchObject({ call_available: true, call_video: null });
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
  it("tells the officer whether to wait for the face before the first word", async () => {
    const first = async (user: string, mode: "voice" | "video" | "hybrid"): Promise<unknown> => (await (await start(await begin(user, mode)))("GET", "/call")).body.face_first;
    expect([await first("f-voice", "voice"), await first("f-video", "video"), await first("f-hybrid", "hybrid")]).toEqual([false, true, false]);
    await setCallSettings(w.app, "alpha", { hybridStartsWithVideo: true });
    expect(await first("f-hybrid-2", "hybrid")).toBe(true);
    const officer = await start(await begin("f-none", "video"));
    w.app.config.faces = false;
    expect((await officer("GET", "/call")).body.face_first).toBe(false);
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
  it("switches between voice and video without touching the call or the step", async () => {
    const person = await begin("switch", "hybrid");
    const officer = await start(person);
    const before = [await person.step(), w.rooms.briefs.size];
    for (const number of [1, 2]) {
      expect((await show(person)).status).toBe(201);
      expect((await officer("GET", "/call")).body.face.number).toBe(number);
      w.advance(30_000);
      expect((await hide(person, "USER")).status).toBe(204);
      expect((await officer("GET", "/call")).body.face).toBeNull();
    }
    expect([await person.step(), w.rooms.briefs.size]).toEqual(before);
    expect(w.rooms.faces.size).toBe(0);
    expect(await row("switch")).toMatchObject({ endedAt: null, faceSince: null, faceSeconds: 60 });
  });
  it("lets the user hide the face only where that is a choice", async () => {
    const person = await begin("fixed", "video");
    await start(person);
    await show(person);
    expect((await hide(person, "USER")).status).toBe(409);
    expect((await hide(person, "NETWORK")).status).toBe(204);
    expect((await show(person)).status).toBe(201);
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
    await setCallSettings(w.app, "alpha", { videoMinutes: 2, fallbackToVoice: false });
    const person = await begin("minutes", "hybrid");
    const officer = await start(person);
    await show(person);
    w.advance(90_000);
    await hide(person, "USER");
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
