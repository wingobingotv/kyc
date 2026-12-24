import type { Platform } from "@kyc/platform-simulator";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { elevenLabs, notConfigured, ownEngine, type EngineOutcome, type Engines } from "../src/adapters/engines.js";
import { publicId } from "../src/core/app.js";
import type { ReadField } from "../src/domain/document.js";
import type { Tenant } from "../src/gen/client.js";
import { judge } from "../src/services/declarations.js";
import { nextAction } from "../src/services/liveness.js";
import { checkDeclarations, processCases } from "../src/services/worker.js";
import { DETAILS, Person, photo, VIDEO, World } from "./harness.js";

/*
 * These engines are stand-ins with a fixed answer. They show what the service does with an answer,
 * and nothing about how good a real one is. That is measured with kyc_engine.measure (see README).
 */
let w: World;
let tenant: Tenant;
let platform: Platform;
let reviewer: Person;
/** What the stand-ins say next. A test changes it. */
let say: { document: Partial<EngineOutcome>; fields: ReadField[]; movement: Partial<EngineOutcome>; genuine: Partial<EngineOutcome>; faces: Partial<EngineOutcome>[]; video: Partial<EngineOutcome>; sound: Buffer | null; heard: (sentence: string) => string };
let down: Set<string>;
let asked: string[];
/** The sentence on the user's screen, as the stand-in for the ears hears it. */
let sentence = "";

const outcome = (o: Partial<EngineOutcome>): EngineOutcome => ({ verdict: "PASS", score: 0.9, engine: "stand-in", engineVersion: "1", modelVersion: "m", thresholdVersion: "t", codes: [], quality: { light: 100 }, problem: null, ...o });
const read = (name: string, value: string, extra: Partial<ReadField> = {}): ReadField => ({ name, value, calendar: name.includes("date") ? "persian" : null, source: "OCR", confidence: 0.95, ...extra });
const READ = [read("full_name", "سارا نمونه"), read("date_of_birth", "1370/01/15"), read("document_number", "0123456789"), read("expiry_date", "1410/01/01")];

beforeEach(async () => {
  w = await World.start();
  ({ tenant, platform } = await w.tenant("alpha"));
  reviewer = await w.admin(tenant, "REVIEWER");
  say = { document: {}, fields: READ, movement: {}, genuine: {}, faces: [{}, {}], video: {}, sound: Buffer.from("wav"), heard: (s) => s };
  [down, asked] = [new Set(), []];
  const ask = async <T>(name: string, answer: () => T): Promise<T> => {
    asked.push(name);
    if (down.has(name)) throw new Error("engine down");
    return answer();
  };
  const engines: Engines = {
    documents: { read: (_i, d) => ask("documents", () => ({ outcome: outcome(say.document), fields: d.side === "front" ? say.fields : [] })) },
    faces: { compare: (_a, _b, sheet) => ask("faces", () => outcome(say.faces[Number(sheet)]!)) },
    movements: { movement: () => ask("movements", () => outcome(say.movement)) },
    genuineness: { genuine: () => ask("genuineness", () => outcome({ verdict: "INCONCLUSIVE", codes: ["NOT_CLEAR"], ...say.genuine })) },
    videos: { watch: (_v, _s, look) => ask(look ? "videos" : "videos without looking", () => ({ outcome: outcome(say.video), seconds: 9, sound: say.sound })) },
  };
  w.app.engines = engines;
  w.app.speech = {
    own: { write: () => ask("own ears", () => ({ text: say.heard(sentence), confidence: 0.9, by: "own" })) },
    elevenLabs: (keepNothing) => ({ write: () => ask(`elevenlabs ${keepNothing}`, () => ({ text: say.heard(sentence), confidence: null, by: "elevenlabs" })) }),
  };
});
afterEach(() => w.stop());

async function begin(user: string, extra: object = {}): Promise<Person> {
  const res = await platform.call<{ case_id: string }>("POST", "/v1/verification-cases", { external_user_id: user, reason_code: "CUMULATIVE_THRESHOLD", workflow_id: "standard_identity_verification", language: "fa-IR", ...extra });
  if (res.status !== 201) throw new Error(JSON.stringify(res.body));
  return again(user, res.body.case_id);
}
async function again(user: string, caseId: string): Promise<Person> {
  const session = await platform.call<{ redirect_url: string }>("POST", "/v1/verification-sessions", { case_id: caseId, external_user_id: user, return_url: "https://alpha.test/account" });
  return w.open(session.body.redirect_url);
}
interface Step { type: string; status: string; code: string | null; attempts: number }
const caseOf = async (): Promise<{ id: string; status: string; version: number; steps: Step[] }> => w.read((tx) => tx.case.findFirstOrThrow({ include: { steps: true } }));
const caseId = async (): Promise<string> => publicId("case", (await caseOf()).id);
const stepOf = async (type: string): Promise<Step> => (await caseOf()).steps.find((s) => s.type === type)!;
const view = async (): Promise<any> => (await reviewer.get(`/v1/admin/cases/${await caseId()}`)).body; // eslint-disable-line @typescript-eslint/no-explicit-any
const mine = async (p: Person): Promise<any> => (await p.get("/v1/me/verification")).body; // eslint-disable-line @typescript-eslint/no-explicit-any
const at = async (p: Person): Promise<string> => `/v1/me/steps/${(await p.step()).id}`;

/** Films the sentence that is on the screen, and lets the worker listen. */
async function declare(p: Person, language = "fa-IR"): Promise<string> {
  const step = await at(p);
  const begun = await p.post(`${step}/declaration`, { consent: true, language, outside: (await mine(p)).declaration.outside });
  sentence = begun.body.text;
  expect((await p.upload(`${step}/declarations/${begun.body.id}/video`, VIDEO)).status).toBe(202);
  await checkDeclarations(w.app);
  return sentence;
}

describe("reading the document", () => {
  it("fills in the form, and passes only what the user and the document agree on", async () => {
    const p = await begin("u");
    await p.complete({ until: "DOCUMENT_ANALYSIS" });
    expect((await mine(p)).reading).toEqual({ full_name: "سارا نمونه", date_of_birth: "1370/01/15", document_number: "0123456789", expiry_date: "1410/01/01", calendar: "persian" });
    await p.post(`${await at(p)}/details`, DETAILS);
    expect(await stepOf("DOCUMENT_ANALYSIS")).toMatchObject({ status: "PASSED", code: null });
    // The form is closed, so what was read is not sent any more.
    expect((await mine(p)).reading).toBeNull();
    const fields = (await view()).document.fields as { name: string; source: string; confidence: number | null }[];
    expect(fields.filter((f) => f.name === "document_number").map((f) => [f.source, f.confidence])).toEqual([["OCR", 0.95], ["USER", null]]);
  });

  it("shows a difference to the reviewer and does not hold it against the user", async () => {
    const p = await begin("u");
    await p.complete({ until: "DOCUMENT_ANALYSIS" });
    expect((await p.post(`${await at(p)}/details`, { ...DETAILS, full_name: "مریم نمونه" })).status).toBe(204);
    expect(await stepOf("DOCUMENT_ANALYSIS")).toMatchObject({ status: "NEEDS_REVIEW", code: "MISMATCH_WITH_DOCUMENT" });
    expect((await view()).document.fields.find((f: { name: string; source: string }) => f.name === "full_name" && f.source === "USER").check).toBe("MISMATCH_WITH_DOCUMENT");
  });

  it("never fills a gap: what was not read goes to a person", async () => {
    say.fields = [read("document_number", "0123456789")];
    const p = await begin("u");
    await p.complete({ until: "DOCUMENT_ANALYSIS" });
    expect((await mine(p)).reading).toEqual({ document_number: "0123456789" });
    await p.post(`${await at(p)}/details`, DETAILS);
    expect(await stepOf("DOCUMENT_ANALYSIS")).toMatchObject({ status: "NEEDS_REVIEW", code: "NOT_FULLY_READ" });
  });

  it("asks for a better photo, warns about an edited one, and lets a person look when the engine is down", async () => {
    const p = await begin("u");
    await p.complete({ until: "DOCUMENT_FRONT" });
    say.document = { problem: "GLARE", verdict: "INCONCLUSIVE" };
    expect((await p.upload(`${await at(p)}/image`, await photo())).body).toEqual({ accepted: false, problem: "GLARE" });
    say.document = { codes: ["EDITED_WITH_SOFTWARE"], verdict: "INCONCLUSIVE" };
    // The user is not told: that would only help someone who did it.
    expect((await p.upload(`${await at(p)}/image`, await photo())).body).toEqual({ accepted: true, problem: null });
    expect(await stepOf("DOCUMENT_FRONT")).toMatchObject({ status: "NEEDS_REVIEW", code: "EDITED_WITH_SOFTWARE" });
    down.add("documents");
    expect((await p.upload(`${await at(p)}/image`, await photo())).body).toEqual({ accepted: true, problem: null });
    expect((await p.step()).type).toBe("DOCUMENT_ANALYSIS");
  });
});

describe("movements", () => {
  it("are chosen at random, never twice in a round, with a turn of the head in each", () => {
    for (let i = 0; i < 300; i++) {
      const round: string[] = [];
      while (round.length < 3) round.push(nextAction(round));
      expect(new Set(round).size).toBe(3);
      expect(round.some((a) => a.startsWith("TURN_"))).toBe(true);
    }
  });

  it("are stored, recorded one by one, and pass only as three in a row", async () => {
    const p = await begin("u");
    await p.complete({ until: "ACTIVE_LIVENESS" });
    const { id } = await p.step();
    expect((await p.move(id)).body).toEqual({ accepted: true, problem: null, finished: false });
    say.movement = { verdict: "FAIL", problem: "MOVEMENT_NOT_SEEN" };
    expect((await p.move(id)).body).toEqual({ accepted: false, problem: "MOVEMENT_NOT_SEEN", finished: false });
    say.movement = {};
    // A new round: the one before the failure no longer counts.
    const positions: number[] = [];
    for (let i = 0; i < 3; i++) {
      positions.push((await p.post(`/v1/me/steps/${id}/challenge`)).body.challenge.position);
      expect((await p.move(id)).body.accepted).toBe(true);
    }
    expect(positions).toEqual([1, 2, 3]);
    expect(await stepOf("ACTIVE_LIVENESS")).toMatchObject({ status: "PASSED", attempts: 2 });
    expect((await view()).evidence.filter((e: { superseded: boolean; kind: string }) => !e.superseded && e.kind.startsWith("LIVENESS")).map((e: { kind: string }) => e.kind)).toEqual(["LIVENESS_1", "LIVENESS_2", "LIVENESS_3"]);
  });

  it("cannot be prepared, sent too soon, twice, late or from another session", async () => {
    const p = await begin("u");
    await p.complete({ until: "ACTIVE_LIVENESS" });
    const { id } = await p.step();
    const [ask, send] = [`/v1/me/steps/${id}/challenge`, `/v1/me/steps/${id}/movement`];
    const sheet = await photo(1000, 600);
    expect((await p.upload(send, sheet)).body.error.code).toBe("CHALLENGE_EXPIRED");
    const first = (await p.post(ask)).body.challenge;
    expect((await p.upload(send, sheet)).body.error.code).toBe("CHALLENGE_EXPIRED");
    // Loading the page again is no way to an easier movement.
    expect((await p.post(ask)).body.challenge).toEqual(first);
    w.advance(3000);
    const both = await Promise.all([p.upload(send, sheet), p.upload(send, sheet)]);
    expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
    await p.post(ask);
    w.advance(26_000);
    expect((await p.upload(send, sheet)).body.error.code).toBe("CHALLENGE_EXPIRED");
    const next = (await p.post(ask)).body.challenge;
    expect(next.position).toBe(1);
    expect(await p.step()).toMatchObject({ problem: "TOO_SLOW" });
    // The movement belongs to the session that asked for it.
    const other = await again("u", await caseId());
    w.advance(3000);
    expect((await other.upload(send, sheet)).status).not.toBe(200);
  });

  it("go to a person after the last try, when the engine is down, or when the user wants another way", async () => {
    for (const [user, prepare, code] of [
      ["tries", () => { say.movement = { verdict: "INCONCLUSIVE", problem: "FACE_TURNED" }; }, "FACE_TURNED"], ["down", () => { say.movement = {}; down.add("movements"); }, "TECHNICAL_ERROR"],
    ] as const) {
      const p = await begin(user);
      await p.complete({ until: "ACTIVE_LIVENESS" });
      const { id } = await p.step();
      prepare();
      let last;
      do last = (await p.move(id)).body; while (!last.finished);
      expect(last).toEqual({ accepted: true, problem: null, finished: true });
      const step = await w.read((tx) => tx.step.findFirstOrThrow({ where: { type: "ACTIVE_LIVENESS", case: { externalUser: { externalId: user } } } }));
      expect(step).toMatchObject({ status: "NEEDS_REVIEW", code });
      expect((await p.step()).type).toBe("PASSIVE_LIVENESS");
    }
    const p = await begin("way");
    await p.complete({ until: "ACTIVE_LIVENESS" });
    expect((await mine(p)).current_step.alternative).toBe(true);
    expect((await p.post(`${await at(p)}/alternative`)).status).toBe(204);
    expect((await p.step()).type).toBe("PASSIVE_LIVENESS");
    // Only these two steps have it. A document cannot be left out this way.
    expect((await p.post(`${await at(p)}/alternative`)).body.error.code).toBe("STEP_NOT_ACTIVE");
    expect(await w.read((tx) => tx.supportRequest.count({ where: { kind: "HUMAN_ALTERNATIVE" } }))).toBe(1);
  });
});

describe("the face", () => {
  it("is never confirmed as genuine by a warning system, and a warning is not shown to the user", async () => {
    say.genuine = { verdict: "INCONCLUSIVE", codes: ["PRESENTATION_ATTACK_SUSPECTED"] };
    const p = await begin("u");
    await p.complete({ until: "PASSIVE_LIVENESS" });
    expect((await p.upload(`${await at(p)}/image`, await photo())).body).toEqual({ accepted: true, problem: null });
    expect(await stepOf("PASSIVE_LIVENESS")).toMatchObject({ status: "NEEDS_REVIEW", code: "PRESENTATION_ATTACK_SUSPECTED" });
    expect(JSON.stringify(await mine(p))).not.toContain("PRESENTATION");
  });

  it("is compared with the document and with the movement, and a stranger is a warning, not a decision", async () => {
    for (const [faces, code] of [[[{}, {}], null], [[{}, { verdict: "FAIL" }], "DIFFERENT_PERSON"], [[{ verdict: "INCONCLUSIVE" }, {}], "INCONCLUSIVE"]] as [Partial<EngineOutcome>[], string | null][]) {
      say.faces = faces;
      const user = `u-${code}`;
      await (await begin(user, { video_declaration: false })).complete();
      await processCases(w.app);
      const c = await w.read((tx) => tx.case.findFirstOrThrow({ where: { externalUser: { externalId: user } }, include: { steps: true } }));
      expect(c.status).toBe("UNDER_REVIEW");
      expect(c.steps.find((s) => s.type === "FACE_MATCHING")).toMatchObject({ status: code ? "NEEDS_REVIEW" : "PASSED", code });
      const body = (await reviewer.get(`/v1/admin/cases/${publicId("case", c.id)}`)).body;
      const matches = body.results.filter((r: { step: string }) => r.step === "FACE_MATCHING");
      expect(matches.map((m: { subject: string; evidence_ids: string[] }) => [m.subject, m.evidence_ids.length])).toEqual([["DOCUMENT:SELFIE", 2], ["SELFIE:MOVEMENT", 2]]);
      expect(matches[0]).toMatchObject({ engine: "stand-in", model_version: "m", threshold_version: "t", quality: { light: 100 } });
    }
  });
});

describe("the declaration", () => {
  const until = async (user = "u", extra: object = {}): Promise<Person> => {
    const p = await begin(user, extra);
    await p.complete({ until: "VIDEO_DECLARATION" });
    return p;
  };

  it("holds the confirmed name, the platform and a new code, and passes when all of it is heard", async () => {
    const p = await until();
    const text = await declare(p);
    expect(text).toMatch(/^من، سارا نمونه، .* Platform alpha .* \d{6} است\.$/);
    expect(await stepOf("VIDEO_DECLARATION")).toMatchObject({ status: "PASSED", code: null });
    await processCases(w.app);
    const [d] = (await view()).declarations;
    expect(d).toMatchObject({ text, heard: text, heard_by: "own", code_heard: true, name_heard: true, sentence_heard: true, seconds: 9 });
    const consents = await w.read((tx) => tx.consent.findMany({ where: { kind: "DECLARATION" } }));
    expect(consents).toHaveLength(1);
    // A platform is never told what was said, and the record in the database is unreadable.
    const row = await w.read((tx) => tx.declaration.findFirstOrThrow());
    expect(Buffer.concat([row.textEnc!, row.heardEnc!, row.nameEnc!, row.codeEnc!]).includes(Buffer.from("نمونه"))).toBe(false);
  });

  it("is asked for again with another code when the code was not heard, and after three tries a person listens", async () => {
    const p = await until();
    say.heard = (s) => s.replace(/\d{6}/, "111111");
    const codes = new Set<string>();
    for (let i = 0; i < 2; i++) {
      codes.add(/\d{6}/.exec(await declare(p))![0]);
      expect(await p.step()).toMatchObject({ type: "VIDEO_DECLARATION", problem: "CODE_NOT_HEARD" });
    }
    codes.add(/\d{6}/.exec(await declare(p))![0]);
    expect(codes.size).toBe(3);
    expect(await stepOf("VIDEO_DECLARATION")).toMatchObject({ status: "NEEDS_REVIEW", code: "CODE_NOT_HEARD", attempts: 3 });
    expect((await caseOf()).status).toBe("SUBMITTED");
  });

  it("leaves everything that is only unclear to a person", () => {
    const heard = { text: "", confidence: 1, by: "own" };
    const good = { heard, code: true, name: true, sentence: true };
    expect(judge(null, [], true, true, good)).toEqual({ retry: null, review: null });
    expect(judge("FACE_NOT_VISIBLE", [], true, true, good)).toEqual({ retry: "FACE_NOT_VISIBLE", review: null });
    expect(judge(null, [], true, true, { ...good, name: false }).review).toBe("NAME_NOT_CLEAR");
    expect(judge(null, [], true, true, { ...good, name: null }).review).toBe("NAME_NOT_CLEAR");
    expect(judge(null, [], true, true, { ...good, sentence: false }).review).toBe("SENTENCE_NOT_WHOLE");
    expect(judge(null, ["LIPS_DO_NOT_MOVE"], true, true, good).review).toBe("LIPS_DO_NOT_MOVE");
    expect(judge(null, [], true, false, good).review).toBe("NOT_CLEAR");
    expect(judge(null, [], true, true, { heard: null, code: null, name: null, sentence: null }).review).toBe("NOT_CONFIGURED");
    expect(judge(null, [], false, false, good).review).toBe("NOT_CONFIGURED");
  });

  it("needs a sentence of this session that is still good, and a real video", async () => {
    const p = await until();
    const step = await at(p);
    const old = (await p.post(`${step}/declaration`, { consent: true, language: "en" })).body;
    const now = (await p.post(`${step}/declaration`, { consent: true, language: "en" })).body;
    expect(old.text).not.toBe(now.text);
    const send = (id: string, data: Buffer = VIDEO): ReturnType<Person["upload"]> => p.upload(`${step}/declarations/${id}/video`, data);
    expect((await send(old.id)).body.error.code).toBe("DECLARATION_EXPIRED");
    expect((await send(now.id, await photo())).body.error.code).toBe("FILE_INVALID");
    w.advance(5 * 60_000);
    expect((await send(now.id)).body.error.code).toBe("DECLARATION_EXPIRED");
    expect((await p.post(`${step}/declaration`, { consent: false, language: "en" })).status).toBe(400);
    const before = w.storage.objects.size;
    const good = (await p.post(`${step}/declaration`, { consent: true, language: "en" })).body;
    const both = await Promise.all([send(good.id), send(good.id)]);
    expect(both.map((r) => r.status).sort()).toEqual([202, 409]);
    expect(w.storage.objects.size).toBe(before + 1);
    expect((await mine(p)).current_step).toMatchObject({ type: "VIDEO_DECLARATION", checking: true });
    expect((await p.post(`${step}/declaration`, { consent: true, language: "en" })).body.error.code).toBe("STEP_NOT_ACTIVE");
  });

  it("does not keep the user waiting when our engine is down", async () => {
    const p = await until();
    down.add("videos");
    await declare(p);
    expect((await p.step()).type).toBe("VIDEO_DECLARATION");
    for (const seconds of [5, 20]) { w.advance(seconds * 1000); await checkDeclarations(w.app); }
    expect(await stepOf("VIDEO_DECLARATION")).toMatchObject({ status: "NEEDS_REVIEW", code: "TECHNICAL_ERROR" });
    expect((await mine(p)).status).toBe("SUBMITTED");
  });

  it("is heard by our own server unless the platform chose ElevenLabs and named its permission", async () => {
    const admin = await w.admin(tenant, "TENANT_ADMIN");
    const speech = "/v1/admin/settings/speech";
    const choice = { declarations: "elevenlabs", calls_first: null, elevenlabs_permission: null, elevenlabs_keep_nothing: true };
    expect((await reviewer.get(speech)).status).toBe(403);
    expect((await admin.post(speech, choice)).status).toBe(400);
    await declare(await until("own"));
    expect(asked).toContain("own ears");
    expect((await admin.post(speech, { ...choice, elevenlabs_permission: "Contract folder, letter of 2026-12-24" })).body).toMatchObject({ declarations: "elevenlabs", ready: { own: true, elevenlabs: true } });
    asked.length = 0;
    await declare(await until("other"));
    expect(asked).toContain("elevenlabs true");
    expect(asked).not.toContain("own ears");
    // Someone who was shown the earlier text agreed to our own server only.
    asked.length = 0;
    const p = await until("earlier");
    await p.declare((await p.step()).id);
    expect(asked).toContain("own ears");
    // The database says the same, whoever writes to it.
    await expect(w.read((tx) => tx.speechSettings.updateMany({ data: { elevenLabsPermission: null } }))).rejects.toThrow();
  });

  it("does not look at a face when the user declined that", async () => {
    const p = await begin("u");
    await p.complete({ biometric: false, until: "VIDEO_DECLARATION" });
    say.video = { verdict: "INCONCLUSIVE", codes: ["FACE_CHECKS_DECLINED"] };
    await declare(p);
    expect(asked).toContain("videos without looking");
    expect(asked).not.toContain("genuineness");
    expect(await stepOf("VIDEO_DECLARATION")).toMatchObject({ status: "NEEDS_REVIEW", code: "FACE_CHECKS_DECLINED" });
  });

  it("starts again when the name on it was corrected later", async () => {
    const p = await until();
    await declare(p);
    await processCases(w.app);
    const c = await caseOf();
    expect((await reviewer.post(`/v1/verification-cases/${publicId("case", c.id)}/resubmission`, { expected_version: c.version, steps: [{ type: "DOCUMENT_ANALYSIS", reason_code: "DETAILS_MISMATCH" }] })).status).toBe(200);
    const back = await again("u", publicId("case", c.id));
    await back.post(`${await at(back)}/details`, { ...DETAILS, full_name: "سارا نمونه‌ای" });
    expect((await back.step()).type).toBe("VIDEO_DECLARATION");
  });

  it("is played to a reviewer once, as a video", async () => {
    await declare(await until());
    const file = (await view()).evidence.find((e: { kind: string }) => e.kind === "DECLARATION");
    const { url } = (await reviewer.post(`/v1/evidence/${file.id}/access-token`, { reason: "Checking the declaration" })).body;
    const res = await reviewer.get(new URL(url).pathname);
    expect(res).toMatchObject({ status: 200, headers: { "content-type": "video/webm", "x-content-type-options": "nosniff" } });
    expect(res.raw.equals(VIDEO)).toBe(true);
    expect((await reviewer.get(new URL(url).pathname)).status).toBe(404);
  });
});

describe("whether a declaration is needed", () => {
  const settings = "/v1/admin/settings/declaration";

  it("is decided by the case, then the workflow, then the platform, and is on at first", async () => {
    const admin = await w.admin(tenant, "TENANT_ADMIN");
    const current = (await admin.get(settings)).body;
    expect(current).toMatchObject({ required: true, max_seconds: 20, workflows: [{ workflow_id: "standard_identity_verification", required: null }] });
    const { templates, max_seconds } = current;
    const save = (required: boolean, workflow: boolean | null): ReturnType<Person["post"]> => admin.post(settings, { required, max_seconds, templates, workflows: [{ workflow_id: "standard_identity_verification", required: workflow }] });
    const needed = async (user: string, extra: object = {}): Promise<boolean> => {
      await begin(user, extra);
      return (await w.read((tx) => tx.step.findFirstOrThrow({ where: { type: "VIDEO_DECLARATION", case: { externalUser: { externalId: user } } } }))).status === "PENDING";
    };
    expect(await needed("1")).toBe(true);
    expect(await needed("2", { video_declaration: false })).toBe(false);
    expect((await save(false, null)).status).toBe(200);
    expect(await needed("3")).toBe(false);
    expect((await save(false, true)).status).toBe(200);
    expect(await needed("4")).toBe(true);
    expect((await save(true, false)).status).toBe(200);
    expect(await needed("5")).toBe(false);
    expect(await needed("6", { video_declaration: true })).toBe(true);
  });

  it("can be changed for an open case, and asked for during the review", async () => {
    const admin = await w.admin(tenant, "SENIOR_REVIEWER");
    const p = await begin("u");
    await p.complete({ until: "VIDEO_DECLARATION" });
    const change = async (required: boolean): ReturnType<Person["post"]> => admin.post(`/v1/verification-cases/${await caseId()}/declaration`, { expected_version: (await caseOf()).version, required, reason_code: "AGREED_WITH_USER" });
    expect((await change(true)).status).toBe(409);
    // It was the last thing to do, so the case is submitted.
    expect((await change(false)).body.status).toBe("SUBMITTED");
    expect((await change(true)).status).toBe(409);
    await processCases(w.app);
    const c = await caseOf();
    expect((await reviewer.post(`/v1/verification-cases/${publicId("case", c.id)}/resubmission`, { expected_version: c.version, steps: [{ type: "VIDEO_DECLARATION", reason_code: "FACE_NOT_CLEAR" }] })).status).toBe(200);
    // Taking it away now would leave the user with an open case and nothing to do in it.
    expect((await change(false)).status).toBe(409);
    expect((await (await again("u", publicId("case", c.id))).step()).type).toBe("VIDEO_DECLARATION");
  });

  it("uses the platform's own sentence, and refuses one without a place for the code", async () => {
    const admin = await w.admin(tenant, "TENANT_ADMIN");
    const { templates } = (await admin.get(settings)).body;
    const body = { required: true, max_seconds: 15, workflows: [], templates: { ...templates, en: "This is {name}. My {platform} account belongs to me alone. The code is {code}." } };
    expect((await admin.post(settings, { ...body, templates: { ...templates, en: "This is {name}. My {platform} account belongs to me alone." } })).body.error.details).toEqual([{ field: "templates.en", rule: "PLACE_CODE" }]);
    expect((await admin.post(settings, body)).status).toBe(200);
    const p = await begin("u");
    await p.complete({ until: "VIDEO_DECLARATION" });
    const begun = await p.post(`${await at(p)}/declaration`, { consent: true, language: "en" });
    expect(begun.body).toMatchObject({ text: expect.stringMatching(/^This is سارا نمونه\. My Platform alpha account/), max_seconds: 15 });
    // Only what differs from our own text is stored.
    expect((await w.read((tx) => tx.declarationSettings.findFirstOrThrow())).templates).toEqual({ en: body.templates.en });
    const other = await w.tenant("beta");
    expect((await (await w.admin(other.tenant, "TENANT_ADMIN")).get(settings)).body.templates.en).toBe(templates.en);
  });
});

describe("the adapters", () => {
  const answer = { engine: "kyc-engine 1.0.0", thresholds: "2026-12-24", verdict: "INCONCLUSIVE", score: 0.3, codes: ["NOT_CLEAR"], problem: null, quality: { eyes: 60 } };

  it("ask our own engine with its token, once more after a broken connection, and never invent an answer", async () => {
    const calls: { url: string; headers: Record<string, string> }[] = [];
    let failures = 1;
    const send: typeof fetch = async (url, init) => {
      calls.push({ url: String(url), headers: init!.headers as Record<string, string> });
      if (failures-- > 0) throw new TypeError("fetch failed");
      return Response.json(answer);
    };
    const { engines } = ownEngine("http://engine:8000", "t".repeat(32), send);
    expect(await engines.faces.compare(Buffer.from("a"), Buffer.from("b"), true)).toMatchObject({ verdict: "INCONCLUSIVE", score: 0.3, engine: "kyc-engine", engineVersion: "1.0.0", thresholdVersion: "2026-12-24", codes: ["NOT_CLEAR"] });
    expect(calls.map((c) => c.url)).toEqual(["http://engine:8000/v1/compare", "http://engine:8000/v1/compare"]);
    expect(calls[0]!.headers.authorization).toBe(`Bearer ${"t".repeat(32)}`);
    failures = 5;
    await expect(engines.faces.compare(Buffer.from("a"), Buffer.from("b"), false)).rejects.toThrow();
  });

  it("send ElevenLabs sound only, and ask it to keep nothing", async () => {
    let seen: { url: string; form: FormData } | undefined;
    const send: typeof fetch = async (url, init) => {
      seen = { url: String(url), form: init!.body as FormData };
      return Response.json({ text: "کد من ۴۸۲۹۱۵ است", language_code: "fas", language_probability: 0.99, words: [] });
    };
    const spoken = await elevenLabs("key", true, send).write(Buffer.from("wav"), "fa-IR");
    expect(spoken.text).toContain("۴۸۲۹۱۵");
    expect(seen!.url).toContain("enable_logging=false");
    expect([...seen!.form.keys()].sort()).not.toContain("keyterms");
    expect(await (seen!.form.get("file") as Blob).text()).toBe("wav");
  });

  it("say that nothing was checked when no engine is set up", async () => {
    expect((await notConfigured.faces.compare(Buffer.alloc(0), Buffer.alloc(0), false)).verdict).toBe("NOT_CONFIGURED");
  });
});
