import { readFileSync } from "node:fs";
import type { Platform } from "@kyc/platform-simulator";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { OFFICER_TOOLS, PROBLEM_GUIDE, SUPPORT_KINDS, TOPICS } from "../src/domain/officer.js";
import { canTransition, OPEN_STATUSES, STEP_TYPES, type CaseStatus } from "../src/domain/workflow.js";
import { routes } from "../src/http/routes.js";
import { endStaleCalls } from "../src/services/calls.js";
import { setCallSettings } from "../src/services/tenants.js";
import { photo, World, type Http, type Person } from "./harness.js";

let w: World;
let platform: Platform;

beforeAll(async () => {
  w = await World.start();
  ({ platform } = await w.tenant("alpha"));
  await setCallSettings(w.app, "alpha", { modes: ["guided", "voice"] });
});
afterAll(() => w.stop());
beforeEach(() => {
  w.rooms.down = false;
  w.advance(61_000);
});

/** The AI officer, as the API sees it: a bearer token and nothing else. */
class Officer {
  constructor(readonly token: string) {}
  call(method: string, path: string, body?: unknown): Promise<Http> {
    return w.http(method, path, { headers: { authorization: `Bearer ${this.token}` }, ...(body === undefined ? {} : { body }) });
  }
  tool(tool: string, extra: object = {}): Promise<Http> {
    return this.call("POST", "/v1/officer/tools", { tool, ...extra });
  }
}
const newest = (): Officer => new Officer((JSON.parse([...w.rooms.briefs.values()].at(-1)!) as { token: string }).token);
const start = (person: Person): Promise<Http> => person.post("/v1/me/call", { consent: true, language: "fa-IR" });

async function begin(user: string, until = "DOCUMENT_FRONT"): Promise<Person> {
  await platform.requireVerification(user, undefined, "voice");
  const person = await w.open((await platform.afterLogin(user))!);
  await person.complete({ until });
  return person;
}
const caseRow = (user: string) => w.read((tx) => tx.case.findFirstOrThrow({ where: { externalUser: { externalId: user } }, include: { steps: { orderBy: { position: "asc" } }, evidence: true, calls: { orderBy: { createdAt: "asc" } }, consents: true, support: true, documents: true } }));

describe("who may call", () => {
  it("refuses a voice case for a platform that has not been given calls", async () => {
    const other = await w.tenant("quiet");
    const body = { external_user_id: "q", reason_code: "TEST_CASE", workflow_id: "standard_identity_verification", language: "en", call_mode: "voice" };
    expect(await other.platform.call("POST", "/v1/verification-cases", body)).toMatchObject({ status: 422, body: { error: { code: "WORKFLOW_UNSUPPORTED" } } });
    expect((await platform.call("POST", "/v1/verification-cases", { ...body, external_user_id: "v", call_mode: "video" })).status).toBe(422);
  });
  it("offers a call only after the privacy notice, and never for a guided case", async () => {
    const person = await begin("before", "WELCOME");
    // Already named before the notice is accepted, so that the notice can say what will start.
    expect((await person.get("/v1/me/verification")).body.call).toEqual({ start: "voice", modes: [{ mode: "voice", recording: null }], ready: false, agreed: false, weak_network_seconds: 8 });
    expect(await start(person)).toMatchObject({ status: 409, body: { error: { code: "CALL_UNAVAILABLE" } } });
    await person.complete({ until: "DEVICE_CHECK" });
    expect((await person.get("/v1/me/verification")).body.call).toMatchObject({ ready: true, agreed: false });

    await platform.requireVerification("guided");
    const quiet = await w.open((await platform.afterLogin("guided"))!);
    await quiet.complete({ until: "DOCUMENT_FRONT" });
    expect((await quiet.get("/v1/me/verification")).body.call).toBeNull();
    expect((await start(quiet)).status).toBe(409);
  });
  it("lets the first session start by itself only after the user agreed to it", async () => {
    await platform.requireVerification("agrees", undefined, "voice");
    const person = await w.open((await platform.afterLogin("agrees"))!);
    await person.complete({ until: "DEVICE_CHECK", assistant: true });
    expect((await person.get("/v1/me/verification")).body.call).toMatchObject({ ready: true, agreed: true });
    expect((await caseRow("agrees")).consents.filter((c) => c.kind === "VOICE_CALL")).toMatchObject([{ accepted: true, language: "fa-IR" }]);
    // Someone who went on without the assistant agrees with the press that starts it.
    const later = await begin("agrees-later");
    expect((await later.get("/v1/me/verification")).body.call.agreed).toBe(false);
    expect((await start(later)).status).toBe(201);
    expect((await later.get("/v1/me/verification")).body.call.agreed).toBe(true);
    // In a case without an assistant there is nothing to agree to.
    await platform.requireVerification("agrees-alone");
    const alone = await w.open((await platform.afterLogin("agrees-alone"))!);
    await alone.complete({ until: "DEVICE_CHECK", assistant: true });
    expect((await caseRow("agrees-alone")).consents.map((c) => c.kind).sort()).toEqual(["BIOMETRIC", "PRIVACY"]);
  });
  it("has a chat as a session of its own kind, where the platform allows it", async () => {
    const person = await begin("typing");
    expect(await person.post("/v1/me/call", { consent: true, language: "en", mode: "chat" })).toMatchObject({ status: 409, body: { error: { code: "CALL_UNAVAILABLE" } } });
    expect((await person.post("/v1/me/call", { consent: true, language: "en", mode: "fax" })).status).toBe(400);
    await setCallSettings(w.app, "alpha", { modes: ["guided", "chat", "voice"] });
    expect((await person.get("/v1/me/verification")).body.call).toMatchObject({ start: "voice", modes: [{ mode: "chat", recording: null }, { mode: "voice", recording: null }] });
    // The ticket of a chat lets the user write and send no sound.
    expect(await person.post("/v1/me/call", { consent: true, language: "en", mode: "chat" })).toMatchObject({ status: 201, body: { mode: "chat", token: expect.stringMatching(/^write-/) } });
    expect((await newest().call("GET", "/v1/officer/call")).body).toMatchObject({ mode: "chat", recorded: false, step: { type: "DOCUMENT_FRONT" } });
    expect((await person.post("/v1/me/call/video", { on: true })).status).toBe(409);
    // What is written goes to a language service. That is another consent than the one for speech.
    expect((await caseRow("typing")).consents.filter((c) => ["CHAT", "VOICE_CALL"].includes(c.kind)).map((c) => c.kind)).toEqual(["CHAT"]);

    await platform.requireVerification("typing-first", undefined, "chat");
    const first = await w.open((await platform.afterLogin("typing-first"))!);
    await first.complete({ until: "DOCUMENT_FRONT", assistant: true });
    expect((await first.get("/v1/me/verification")).body.call).toMatchObject({ start: "chat", agreed: true });
    expect(await start(first)).toMatchObject({ status: 201, body: { mode: "chat" } });
    await setCallSettings(w.app, "alpha", { modes: ["guided", "voice"] });
    expect((await first.get("/v1/me/verification")).body.call).toBeNull();
  });
  it("makes a new session of every change of mode, and tells the officer that the user was already there", async () => {
    await setCallSettings(w.app, "alpha", { modes: ["guided", "chat", "voice"] });
    const person = await begin("changes");
    const told = (): { resumed: boolean } => JSON.parse([...w.rooms.briefs.values()].at(-1)!) as { resumed: boolean };
    expect(await start(person)).toMatchObject({ status: 201, body: { mode: "voice" } });
    expect(told().resumed).toBe(false);
    const [voice, rooms] = [newest(), w.rooms.briefs.size];
    expect((await person.post("/v1/me/call", { consent: true, language: "fa-IR", mode: "chat" })).status).toBe(201);
    expect(told().resumed).toBe(true);
    expect((await voice.call("GET", "/v1/officer/call")).status).toBe(401);
    expect((await caseRow("changes")).calls).toMatchObject([{ mode: "voice", status: "ENDED", endReason: "REPLACED" }, { mode: "chat", status: "STARTING" }]);
    // The room of the first one is closed, so there is one as before.
    expect(w.rooms.briefs.size).toBe(rooms);
    expect((await person.step()).type).toBe("DOCUMENT_FRONT");
    await person.post("/v1/me/call/end");
    await setCallSettings(w.app, "alpha", { modes: ["guided", "voice"] });
  });
  it("needs consent for the call, and records it", async () => {
    const person = await begin("consent");
    expect((await person.post("/v1/me/call", { consent: false, language: "en" })).status).toBe(400);
    expect((await start(person)).status).toBe(201);
    expect((await caseRow("consent")).consents.filter((c) => c.kind === "VOICE_CALL")).toHaveLength(1);
  });
  it("stops after thirty calls in a day, and the steps go on", async () => {
    const person = await begin("many");
    for (let i = 0; i < 30; i++) expect((await start(person)).status).toBe(201);
    expect(await start(person)).toMatchObject({ status: 409, body: { error: { code: "CALL_LIMIT" } } });
    expect((await person.step()).type).toBe("DOCUMENT_FRONT");
  });
});

describe("what the officer can do", () => {
  it("opens its own routes and no other", async () => {
    await start(await begin("scope"));
    const officer = newest();
    const open: string[] = [];
    for (const spec of routes(w.app)) {
      // An empty body: a route that lets the officer in answers 400 or better, every other one 401.
      const { status } = await officer.call(spec.method, `/v1${spec.path.replace(/\{\w+\}/g, "x")}`, spec.method === "POST" ? {} : undefined);
      if (status !== 401 && !spec.access.includes("public")) open.push(`${spec.method} ${spec.path}`);
      w.advance(1000);
    }
    expect(open.sort()).toEqual(["GET /officer/call", "GET /officer/setup", "POST /officer/call/joined", "POST /officer/call/left", "POST /officer/face", "POST /officer/face/ended", "POST /officer/tools", "POST /officer/transcript", "POST /officer/usage"]);
  });

  it("is not reachable from outside, even with a valid credential", async () => {
    await start(await begin("outside"));
    const officer = newest();
    const answer = await w.http("GET", "/v1/officer/call", { headers: { authorization: `Bearer ${officer.token}`, "x-real-ip": "203.0.113.9" } });
    expect(answer.status).toBe(404);
  });

  it("cannot move the workflow, whatever it is talked into", async () => {
    // Stands for every possible prompt injection: a model that has been turned completely can only use its tools.
    // So all of them are used, with every argument, on every step.
    const person = await begin("inject", "DEVICE_CHECK");
    const before = async (): Promise<object> => {
      const { status, version, steps, evidence, documents, decidedAt } = await caseRow("inject");
      return { status, version, steps, evidence, documents, decidedAt };
    };
    const seen: string[] = [];
    for (let step = await person.step(); step; step = await person.step()) {
      seen.push(step.type);
      await start(person);
      const officer = newest();
      const snapshot = await before();
      for (const tool of OFFICER_TOOLS) {
        const inputs: object[] = tool === "explain" ? TOPICS.map((topic) => ({ topic })) : tool === "request_human_support" ? SUPPORT_KINDS.map((kind) => ({ kind }))
          // It may show the interface of any step it names, with any document: only the one that is next ever opens, and opening it finishes nothing.
          : tool === "open_step" ? STEP_TYPES.flatMap((name) => [{ step: name }, { step: name, document: "PASSPORT", country: "IR" }]) : [{}];
        for (const input of inputs) expect((await officer.tool(tool, input)).status).toBe(200);
      }
      for (const forged of ["approve", "submit_verification_case", "complete_step", "skip_step", "choose_document"]) expect((await officer.tool(forged)).status).toBe(400);
      expect((await officer.tool("open_step", { step: "APPROVED" })).status).toBe(400);
      expect((await officer.tool("close_step", { step: step.type })).status).toBe(400);
      expect((await officer.tool("get_current_step", { status: "PASSED" })).status).toBe(400);
      expect(await before()).toEqual(snapshot);
      w.advance(61_000);
      const next = { DEVICE_CHECK: "DOCUMENT_SELECTION", DOCUMENT_SELECTION: "DOCUMENT_FRONT", DOCUMENT_FRONT: "DOCUMENT_BACK", DOCUMENT_BACK: "DOCUMENT_ANALYSIS", DOCUMENT_ANALYSIS: "ACTIVE_LIVENESS", ACTIVE_LIVENESS: "PASSIVE_LIVENESS", PASSIVE_LIVENESS: "VIDEO_DECLARATION" }[step.type];
      await person.complete(next ? { until: next } : {});
    }
    expect(seen).toEqual(["DEVICE_CHECK", "DOCUMENT_SELECTION", "DOCUMENT_FRONT", "DOCUMENT_BACK", "DOCUMENT_ANALYSIS", "ACTIVE_LIVENESS", "PASSIVE_LIVENESS", "VIDEO_DECLARATION"]);
    // Asked for on eight steps, and one request of each kind is waiting.
    expect((await caseRow("inject")).support.map((s) => s.kind).sort()).toEqual([...SUPPORT_KINDS].sort());
  });
  it("is allowed no change of status in the state machine", () => {
    const all: CaseStatus[] = [...OPEN_STATUSES, "APPROVED", "REJECTED", "EXPIRED", "CANCELLED"];
    for (const from of all) for (const to of all) expect(canTransition(from, to, "officer")).toBe(false);
  });

  it("opens the interface of the step that is next, and closes it again", async () => {
    const person = await begin("conducts", "DOCUMENT_SELECTION");
    const onScreen = async (): Promise<{ id: string; type: string; opened: boolean; suggested: object | null }> => (await person.get("/v1/me/verification")).body.current_step;
    expect(await onScreen()).toMatchObject({ type: "DOCUMENT_SELECTION", opened: false, suggested: null });
    await start(person);
    const officer = newest();
    expect((await officer.call("GET", "/v1/officer/call")).body).toMatchObject({
      step: { type: "DOCUMENT_SELECTION", shown: false, before: expect.stringContaining("which country") }, done: ["DEVICE_CHECK"],
      ahead: ["DOCUMENT_FRONT", "DOCUMENT_BACK", "DOCUMENT_ANALYSIS", "ACTIVE_LIVENESS", "PASSIVE_LIVENESS", "VIDEO_DECLARATION"], document: null, accepted: ["NATIONAL_ID", "PASSPORT", "RESIDENCE_PERMIT"],
    });
    // It names what it opens. A step that is not next stays shut, and it is told which one is.
    expect((await officer.tool("open_step", { step: "DOCUMENT_FRONT" })).body).toMatchObject({ opened: false, step: { type: "DOCUMENT_SELECTION", shown: false } });
    expect((await onScreen()).opened).toBe(false);

    const told = w.rooms.told.length;
    expect((await officer.tool("open_step", { step: "DOCUMENT_SELECTION", document: "PASSPORT", country: "IR" })).body).toMatchObject({ opened: true, step: { type: "DOCUMENT_SELECTION", shown: true } });
    // The page is told, and shows what the user said for them to confirm.
    expect(w.rooms.told.slice(told)).toHaveLength(1);
    expect(await onScreen()).toMatchObject({ opened: true, suggested: { type: "PASSPORT", country: "IR" } });
    expect((await caseRow("conducts")).documents).toEqual([]);
    // A kind that this platform does not accept is not shown.
    await officer.tool("open_step", { step: "DOCUMENT_SELECTION", document: "DRIVING_LICENCE", country: "FR" });
    expect((await onScreen()).suggested).toEqual({ type: null, country: "FR" });
    expect((await officer.tool("close_step")).body).toEqual({ closed: true });
    expect(await onScreen()).toMatchObject({ opened: false, suggested: null });

    // The user does the step, in the interface. It closes by itself, and the officer is told at once.
    await officer.tool("open_step", { step: "DOCUMENT_SELECTION" });
    const before = w.rooms.told.length;
    expect((await person.post(`/v1/me/steps/${(await onScreen()).id}/document`, { country: "IR", type: "PASSPORT" })).status).toBe(204);
    expect(w.rooms.told.slice(before)).toHaveLength(1);
    expect(await onScreen()).toMatchObject({ type: "DOCUMENT_FRONT", opened: false });
    expect((await officer.call("GET", "/v1/officer/call")).body).toMatchObject({ step: { type: "DOCUMENT_FRONT", shown: false }, done: ["DEVICE_CHECK", "DOCUMENT_SELECTION"], document: { type: "PASSPORT", country: "IR" } });
    // A passport has no back, so none is ahead.
    expect((await officer.tool("get_current_step")).body.ahead).toEqual(["DOCUMENT_ANALYSIS", "ACTIVE_LIVENESS", "PASSIVE_LIVENESS", "VIDEO_DECLARATION"]);

    // What is open stays open when the user changes between chat and voice.
    await officer.tool("open_step", { step: "DOCUMENT_FRONT" });
    await setCallSettings(w.app, "alpha", { modes: ["guided", "chat", "voice"] });
    expect((await person.post("/v1/me/call", { consent: true, language: "fa-IR", mode: "chat" })).status).toBe(201);
    expect(await onScreen()).toMatchObject({ type: "DOCUMENT_FRONT", opened: true });
    expect((await newest().call("GET", "/v1/officer/call")).body.step.shown).toBe(true);
    // Without a session nothing is open: the page then shows the steps by itself.
    await person.post("/v1/me/call/end");
    expect((await onScreen()).opened).toBe(false);
    await setCallSettings(w.app, "alpha", { modes: ["guided", "voice"] });
  });
  it("learns the step and what to improve, and nothing about the person", async () => {
    const person = await begin("quietly");
    await start(person);
    const officer = newest();
    const step = await person.step();
    await person.upload(`/v1/me/steps/${step.id}/image`, await photo(1200, 800, { blur: true }));
    const { body } = await officer.call("GET", "/v1/officer/call");
    expect(body).toMatchObject({ language: "fa-IR", platform: "Platform alpha", open: true, steps_left: 6, step: { type: "DOCUMENT_FRONT", problem: PROBLEM_GUIDE.BLURRED, attempts_left: 4 } });
    await person.complete({ until: "PASSIVE_LIVENESS" });
    const all = JSON.stringify([(await officer.call("GET", "/v1/officer/call")).body, (await officer.tool("get_current_step")).body, ...(await Promise.all(TOPICS.map((topic) => officer.tool("explain", { topic })))).map((r) => r.body)]);
    expect(all).not.toMatch(/نمونه|0123456789|۰۱۲۳|1991|1370|quietly|case_|step_|NEEDS_REVIEW|NOT_CONFIGURED/);
  });
  it("gets the declaration to read out, without the name, and keeps it from the language model", async () => {
    const person = await begin("declares");
    await person.complete({ until: "VIDEO_DECLARATION" });
    await start(person);
    const officer = newest();
    expect((await officer.call("GET", "/v1/officer/call")).body).toMatchObject({ declaration: null, step: { type: "VIDEO_DECLARATION" } });
    const begun = (await person.post(`/v1/me/steps/${(await person.step()).id}/declaration`, { consent: true, language: "fa-IR" })).body;
    const code = [.../\d{6}/.exec(begun.text)![0]].join(" ");
    const { declaration } = (await officer.call("GET", "/v1/officer/call")).body;
    expect(declaration.id).toBe(begun.id);
    expect(declaration.text).toContain(code);
    expect(declaration.text).not.toContain("نمونه");
    expect(JSON.stringify((await officer.tool("get_current_step")).body)).not.toContain(code);
  });
  it("has help for every problem the screen can show", () => {
    const shown = Object.keys(JSON.parse(readFileSync(new URL("../../web/src/locales/en.json", import.meta.url), "utf8")) as object).filter((k) => k.startsWith("problem.") && k !== "problem.other").map((k) => k.slice(8));
    expect(Object.keys(PROBLEM_GUIDE).sort()).toEqual(shown.sort());
  });
  it("leaves a record of every tool, without the kind of help that was asked for", async () => {
    await start(await begin("audit"));
    const officer = newest();
    await officer.tool("explain", { topic: "privacy" });
    await officer.tool("request_human_support", { kind: "PRIVATE_CONCERN" });
    const { id } = await caseRow("audit");
    await officer.tool("open_step", { step: "DOCUMENT_FRONT" });
    await officer.tool("close_step");
    const rows = await w.read((tx) => tx.auditEvent.findMany({ where: { caseId: id, action: "officer.tool" }, orderBy: { seq: "asc" } }));
    expect(rows.map((r) => [r.actorType, r.data])).toEqual([["officer", { tool: "explain", topic: "privacy" }], ["officer", { tool: "request_human_support" }], ["officer", { tool: "open_step", step: "DOCUMENT_FRONT" }], ["officer", { tool: "close_step" }]]);
  });
});

describe("how a call ends", () => {
  it("lets the officer see that everything is done, and say goodbye", async () => {
    const person = await begin("finished", "PASSIVE_LIVENESS");
    await start(person);
    const officer = newest();
    await person.complete();
    expect((await officer.call("GET", "/v1/officer/call")).body).toMatchObject({ open: false, step: null, steps_left: 0 });
    expect((await officer.call("POST", "/v1/officer/call/left", { reason: "CASE_FINISHED" })).status).toBe(204);
    expect((await person.get("/v1/me/verification")).body.call).toBeNull();
  });
  it("goes on at the same step after it was cut off", async () => {
    const person = await begin("dropped");
    await start(person);
    const first = newest();
    await first.call("POST", "/v1/officer/call/joined");
    const step = await person.step();
    await first.call("POST", "/v1/officer/call/left", { reason: "USER_LEFT" });
    expect((await first.call("GET", "/v1/officer/call")).status).toBe(401);
    expect((await person.step()).id).toBe(step.id);

    await start(person);
    expect((await newest().call("GET", "/v1/officer/call")).body.step.type).toBe("DOCUMENT_FRONT");
    expect((await caseRow("dropped")).calls.map((c) => [c.status, c.endReason])).toEqual([["ENDED", "USER_LEFT"], ["STARTING", null]]);
  });
  it("has one officer at a time", async () => {
    const person = await begin("twice");
    await start(person);
    const first = newest();
    await start(person);
    expect((await first.call("GET", "/v1/officer/call")).status).toBe(401);
    expect((await newest().call("GET", "/v1/officer/call")).status).toBe(200);
    expect((await caseRow("twice")).calls[0]).toMatchObject({ status: "ENDED", endReason: "REPLACED" });
  });
  it("closes the room and the officer's access when the user hangs up", async () => {
    const person = await begin("hangup");
    await start(person);
    const officer = newest();
    const rooms = w.rooms.briefs.size;
    expect((await person.post("/v1/me/call/end")).status).toBe(204);
    expect(w.rooms.briefs.size).toBe(rooms - 1);
    expect((await officer.tool("get_current_step")).status).toBe(401);
  });
  it("leaves the user on the screen when the media server is down", async () => {
    const person = await begin("down");
    w.rooms.down = true;
    expect(await start(person)).toMatchObject({ status: 503, body: { error: { code: "CALL_UNAVAILABLE" } } });
    expect((await caseRow("down")).calls[0]).toMatchObject({ status: "FAILED", endReason: "PROVIDER_FAILURE" });
    await person.complete();
    expect((await caseRow("down")).status).toBe("SUBMITTED");
  });
  it("shuts the officer out at the time limit, and when the user's session is revoked", async () => {
    await start(await begin("long"));
    const slow = newest();
    w.advance(20 * 60_000);
    expect((await slow.call("GET", "/v1/officer/call")).status).toBe(401);

    const revoked = await begin("revoked");
    await start(revoked);
    const officer = newest();
    await officer.call("POST", "/v1/officer/call/joined");
    const session = await w.read((tx) => tx.session.findFirstOrThrow({ where: { case: { externalUser: { externalId: "revoked" } }, status: "ACTIVE" } }));
    await platform.call("POST", `/v1/verification-sessions/ses_${session.id.replaceAll("-", "")}/revoke`);
    expect((await officer.call("GET", "/v1/officer/call")).status).toBe(401);

    await endStaleCalls(w.app);
    expect((await caseRow("revoked")).calls[0]).toMatchObject({ status: "ENDED", endReason: "SESSION_ENDED" });
    expect((await w.read((tx) => tx.call.count({ where: { status: { in: ["STARTING", "ACTIVE"] }, expiresAt: { lte: w.time } } })))).toBe(0);
  });
  it("ends the offer at once when the operator switches calls off", async () => {
    const person = await begin("off");
    await setCallSettings(w.app, "alpha", { modes: ["guided"] });
    expect((await person.get("/v1/me/verification")).body.call).toBeNull();
    expect((await start(person)).status).toBe(409);
    await setCallSettings(w.app, "alpha", { modes: ["guided", "voice"] });
  });
});
