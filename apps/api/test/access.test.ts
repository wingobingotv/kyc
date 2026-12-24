import { randomUUID } from "node:crypto";
import type { Platform } from "@kyc/platform-simulator";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { forTenant, publicId } from "../src/core/app.js";
import { uuid } from "../src/core/crypto.js";
import { routes } from "../src/http/routes.js";
import type { Tenant } from "../src/gen/client.js";
import { ADMIN, cookieOf, Person, WEB, World } from "./harness.js";

let w: World;
let a: { tenant: Tenant; platform: Platform };
let b: { tenant: Tenant; platform: Platform };
let ids: Record<string, string>;
let owner: Person;

beforeAll(async () => {
  w = await World.start();
  a = await w.tenant("alpha");
  b = await w.tenant("beta");
  const { caseId } = await a.platform.requireVerification("a-user", "a@example.test");
  const session = await a.platform.call<{ session_id: string; redirect_url: string }>("POST", "/v1/verification-sessions", { case_id: caseId, external_user_id: "a-user", return_url: "https://alpha.test/account" });
  owner = await w.open(session.body.redirect_url);
  const stepId = (await owner.step()).id;
  await owner.complete();
  await w.work();
  const admin = await w.admin(a.tenant, "SENIOR_REVIEWER");
  const [evidence] = (await admin.get(`/v1/verification-cases/${caseId}/evidence`)).body;
  await owner.post("/v1/me/support-requests", { kind: "PRIVATE_CONCERN" });
  const declarationId = (await admin.get(`/v1/admin/cases/${caseId}`)).body.declarations[0].id as string;
  const [help] = (await admin.get(`/v1/admin/cases/${caseId}`)).body.support_requests;
  const link = (await admin.post(`/v1/evidence/${evidence.id}/access-token`, { reason: "Isolation test" })).body.url as string;
  const [delivery] = (await admin.get("/v1/admin/webhook-deliveries")).body;
  ids = { caseId, sessionId: session.body.session_id, stepId, externalUserId: "a-user", evidenceId: evidence.id, deliveryId: delivery.id, supportRequestId: help.id, declarationId, token: link.split("/").at(-1)!, ...(await recording(a.tenant.id)), ...(await rule()) };
});
afterAll(() => w.stop());
beforeEach(() => w.advance(61_000));

const RULE = { name: "Isolation", mode: "on", priority: 1, signals: [], condition: { fact: "a", op: "eq", value: 1 }, cooldown_hours: 0, action: { type: "INVESTIGATE", reason_code: "TEST" } };
const OFFICER = { title: "Isolation", active: false, position: 1, voices: { en: { name: "Emma", azure: null, elevenlabs: null, rate: 1 } }, workflows: [], avatar: null, manner: "" };
/** One of platform a's, and an investigation that it started. */
async function rule(): Promise<Record<"ruleId" | "runId" | "officerId" | "adminId", string>> {
  const manager = await w.admin(a.tenant, "TENANT_ADMIN", "rules@alpha.test");
  const made = await manager.post("/v1/rules", RULE);
  await a.platform.call("POST", "/v1/risk-events", { source_event_id: "1", external_user_id: "a-user", type: "TEST", occurred_at: w.time.toISOString(), language: "en", attributes: { a: 1 } });
  return { adminId: (await manager.get("/v1/admin/staff")).body[0].id, officerId: (await manager.post("/v1/admin/officers", OFFICER)).body.id, ruleId: made.body.id, runId: (await manager.get("/v1/rule-runs")).body.items[0].id };
}

/** One that belongs to platform a and could be played. */
async function recording(tenantId: string): Promise<{ recordingId: string; partId: string }> {
  const [callId, recordingId, partId] = [uuid(), uuid(), uuid()];
  await w.read(async (tx) => {
    const { id: sessionId, caseId } = await tx.session.findFirstOrThrow({ where: { tenantId } });
    await tx.call.create({ data: { id: callId, tenantId, caseId, sessionId, language: "en", tokenHash: new Uint8Array(32), status: "ENDED", expiresAt: w.time } });
    await tx.recording.create({ data: { id: recordingId, tenantId, caseId, callId, mode: "audio", required: false, transcript: false, quality: "low", retentionDays: 1, status: "COMPLETED" } });
    await tx.recordingPart.create({ data: { id: partId, tenantId, recordingId, kind: "CALL", room: "r", status: "COMPLETED", sha256: "0", pieces: 1, sizeBytes: 1, durationMs: 1, startedAt: w.time } });
  });
  return { recordingId: publicId("rec", recordingId), partId: publicId("part", partId) };
}

const later = "2027-06-01T00:00:00.000Z";
const BODIES: Record<string, unknown> = {
  approve: { expected_version: 1, reason_code: "OK_CONFIRMED" }, reject: { expected_version: 1, reason_code: "OK_CONFIRMED" }, cancel: { expected_version: 1, reason_code: "OK_CONFIRMED" },
  resubmission: { expected_version: 1, steps: [{ type: "DOCUMENT_FRONT", reason_code: "UNCLEAR" }] }, extend: { expected_version: 1, due_at: later },
  notes: { text: "note" }, assign: { admin_id: "me" }, escalate: { reason_code: "UNSURE_PERSON" }, close: { note: "Isolation test" }, "access-token": { reason: "Isolation test" }, access: { reason: "Isolation test" }, consents: { privacy: true, biometric: true, language: "en" }, "device-check": { camera: true },
  declaration: { expected_version: 1, reason_code: "OK_CONFIRMED", required: false }, document: { country: "IR", type: "PASSPORT" }, details: { full_name: "x", date_of_birth: "1990-01-01", document_number: "1", calendar: "gregorian" },
};
const fill = (path: string): string => `/v1${path.replace(/\{(\w+)\}/g, (_, name: string) => ids[name]!)}`;

describe("behind nginx", () => {
  it("answers, and counts each visitor's requests separately", async () => {
    const ask = async (address: string): Promise<number> => (await w.http("GET", "/v1/keys", { headers: { "x-real-ip": address } })).status;
    for (let i = 0; i < 10; i++) expect(await ask("203.0.113.9")).toBe(200);
    expect(await ask("203.0.113.9")).toBe(429);
    expect(await ask("2001:db8::7")).toBe(200);
  });
});

describe("tenant isolation", () => {
  it("answers 404 to another tenant on every route that names something", async () => {
    const senior = await w.admin(b.tenant, "SENIOR_REVIEWER");
    const manager = await w.admin(b.tenant, "TENANT_ADMIN");
    await b.platform.requireVerification("b-user");
    const user = await w.open((await b.platform.afterLogin("b-user"))!);
    const tried: string[] = [];
    for (const spec of routes(w.app).filter((s) => s.path.includes("{") && !s.access.includes("public"))) {
      const path = fill(spec.path);
      // Someone who may use the route, so that only the platform is the wrong one.
      const admin = spec.roles?.includes("SENIOR_REVIEWER") ? senior : manager;
      const body = spec.path === "/me/steps/{stepId}/declaration" ? { consent: true, language: "en" } : spec.path === "/rules/{ruleId}" ? { ...RULE, expected_version: 1 } : spec.path === "/admin/staff/{adminId}" ? { role: "REVIEWER", active: false } : spec.path === "/admin/officers/{officerId}" ? { ...OFFICER, expected_version: 1 } : BODIES[path.split("/").at(-1)!] ?? {};
      const answers: { status: number; body: unknown }[] = [];
      if (spec.access.includes("platform")) answers.push(await b.platform.call(spec.method, path, spec.method === "POST" ? (body as object) : undefined));
      if (spec.access.includes("admin")) answers.push(spec.method === "GET" ? await admin.get(path) : await admin.post(path, body));
      if (spec.access.includes("user")) answers.push(await (spec.binary ? user.upload(path, Buffer.from("x")) : user.post(path, body)));
      for (const answer of answers) {
        const at = `${spec.method} ${spec.path}`;
        tried.push(at);
        if (spec.path.endsWith("/verification-status")) expect(answer.body, at).toMatchObject({ verified: false, required: false, active_case: null });
        // An upload names no case in its answer: the step is simply not this user's current one.
        else expect(answer.status, at).toBe(spec.binary ? 409 : 404);
        expect(JSON.stringify(answer.body), at).not.toContain(ids.caseId);
      }
    }
    expect(new Set(tried).size).toBeGreaterThanOrEqual(20);
  });

  it("lists only the caller's own cases and deliveries", async () => {
    const list = await b.platform.call<{ items: { external_user_id: string }[] }>("GET", "/v1/verification-cases");
    expect(list.body.items.map((c) => c.external_user_id)).toEqual(["b-user"]);
  });

  it("cannot start a session for another tenant's case or another user's case", async () => {
    const make = (p: Platform, user: string): Promise<{ status: number }> => p.call("POST", "/v1/verification-sessions", { case_id: ids.caseId, external_user_id: user, return_url: "https://alpha.test/account" });
    expect((await make(b.platform, "a-user")).status).toBe(404);
    expect((await make(a.platform, "someone-else")).status).toBe(404);
  });

  it("is enforced by the database, not only by the queries", async () => {
    expect(await forTenant(w.app, b.tenant.id, (tx) => tx.case.count({ where: { tenantId: a.tenant.id } }))).toBe(0);
    expect(await w.app.db.case.count()).toBe(0);
    await expect(forTenant(w.app, b.tenant.id, (tx) => tx.workflow.create({ data: { id: randomUUID(), tenantId: a.tenant.id, key: "x" } }))).rejects.toThrow();
    const enabled = await w.pg.query<{ relname: string }>("select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind = 'r' and exists (select 1 from pg_attribute t where t.attrelid = c.oid and t.attname = 'tenant_id') and not c.relrowsecurity");
    expect(enabled.rows).toEqual([]);
  });
});

describe("who may call what", () => {
  it("refuses every closed route without a credential", async () => {
    for (const spec of routes(w.app).filter((s) => !s.access.includes("public"))) {
      const res = await w.http(spec.method, fill(spec.path), { origin: WEB, ...(spec.method === "POST" ? { body: {} } : {}) });
      expect(res.status, spec.path).toBe(401);
    }
  });
  it("gives a platform no way to decide, and a user no way into the review", async () => {
    for (const name of ["approve", "reject", "resubmission"]) expect((await a.platform.call("POST", `/v1/verification-cases/${ids.caseId}/${name}`, BODIES[name] as object)).status).toBe(401);
    expect((await owner.get(`/v1/admin/cases/${ids.caseId}`)).status).toBe(401);
    expect((await owner.get("/v1/verification-cases")).status).toBe(401);
  });
  it("keeps each role to its own work", async () => {
    const [compliance, manager, reviewer] = [await w.admin(a.tenant, "COMPLIANCE"), await w.admin(a.tenant, "TENANT_ADMIN"), await w.admin(a.tenant, "REVIEWER")];
    const at = `/v1/verification-cases/${ids.caseId}`;
    expect((await compliance.post(`${at}/approve`, BODIES.approve)).status).toBe(403);
    expect((await compliance.get(`${at}/audit-events`)).status).toBe(200);
    expect((await manager.post(`${at}/approve`, BODIES.approve)).status).toBe(403);
    expect((await manager.get(`/v1/admin/cases/${ids.caseId}`)).status).toBe(403);
    expect((await manager.get(`${at}/evidence`)).status).toBe(403);
    expect((await reviewer.get(`${at}/audit-events`)).status).toBe(403);
    expect((await reviewer.post(`${at}/cancel`, BODIES.cancel)).status).toBe(403);
  });
  it("needs our own page for every change made with a cookie", async () => {
    const path = "/v1/me/support-requests";
    const body = { kind: "HELP" };
    for (const [origin, csrf] of [["https://evil.test", "1"], [ADMIN, "1"], [WEB, "0"], [undefined, "1"]] as const) {
      expect((await w.http("POST", path, { cookie: owner.cookie, body, headers: { ...(origin ? { origin } : {}), "x-kyc-csrf": csrf } })).status).toBe(403);
    }
    expect((await owner.post(path, body)).status).toBe(202);
    // Signing a visitor in to a stranger's case would let the stranger collect their documents.
    expect((await w.http("POST", "/v1/verification-sessions/exchange-token", { origin: "https://evil.test", body: { grant: "x".repeat(43) } })).status).toBe(403);
  });
  it("sets cookies that scripts and other sites cannot use", async () => {
    await a.platform.requireVerification("cookie-user");
    const grant = new URL((await a.platform.afterLogin("cookie-user"))!).hash.slice("#grant=".length);
    const res = await w.http("POST", "/v1/verification-sessions/exchange-token", { origin: WEB, body: { grant } });
    expect(String(res.headers["set-cookie"])).toMatch(/^__Host-kyc_session=[\w-]{43}; Path=\/; Max-Age=7200; HttpOnly; Secure; SameSite=Strict$/);
  });
});

describe("platform requests", () => {
  const create = { external_user_id: "idem", reason_code: "CUMULATIVE_THRESHOLD", workflow_id: "standard_identity_verification", language: "en" };
  it("work once per signature", async () => {
    const seen: [string, RequestInit][] = [];
    const spy = new (a.platform.constructor as typeof Platform)({ ...(a.platform as unknown as { options: ConstructorParameters<typeof Platform>[0] }).options, fetch: (input, init) => { seen.push([String(input), init!]); return w.fetch(input, init); } });
    expect((await spy.call("GET", "/v1/verification-cases")).status).toBe(200);
    expect((await w.fetch(...seen[0]!)).status).toBe(401);
  });
  it("give the same answer for the same key, and refuse the key for something else", async () => {
    const key = randomUUID();
    const [first, second] = [await a.platform.call<{ case_id: string }>("POST", "/v1/verification-cases", create, key), await a.platform.call<{ case_id: string }>("POST", "/v1/verification-cases", create, key)];
    expect(first.status).toBe(201);
    expect(second).toEqual(first);
    expect((await a.platform.call<{ error: { code: string } }>("POST", "/v1/verification-cases", { ...create, language: "ar" }, key)).body.error.code).toBe("IDEMPOTENCY_CONFLICT");
    // Another tenant may happen to use the same key.
    expect((await b.platform.call("POST", "/v1/verification-cases", create, key)).status).toBe(201);
  });
  it("can retry a key whose first request died half-way, but not at once", async () => {
    const key = randomUUID();
    await a.platform.call("POST", "/v1/verification-cases", create, key);
    await forTenant(w.app, a.tenant.id, (tx) => tx.idempotencyKey.updateMany({ where: { key }, data: { statusCode: null } }));
    expect((await a.platform.call<{ error: { code: string } }>("POST", "/v1/verification-cases", create, key)).body.error.code).toBe("IDEMPOTENCY_IN_PROGRESS");
    w.advance(60_000);
    expect((await a.platform.call("POST", "/v1/verification-cases", create, key)).status).toBe(200);
  });
  it("never open a second case for the same user and workflow", async () => {
    const all = await Promise.all([1, 2, 3].map(() => a.platform.call<{ case_id: string }>("POST", "/v1/verification-cases", { ...create, external_user_id: "parallel" })));
    expect(new Set(all.map((r) => r.body.case_id)).size).toBe(1);
    expect(all.map((r) => r.status).sort()).toEqual([200, 200, 201]);
  });
  it("are refused, not half done, when they ask for something this version lacks", async () => {
    for (const extra of [{ call_mode: "video" }, { required_steps: ["PROOF_OF_ADDRESS"] }, { workflow_id: "other" }]) {
      expect((await a.platform.call<{ error: { code: string } }>("POST", "/v1/verification-cases", { ...create, external_user_id: "x", ...extra })).body.error.code).toBe("WORKFLOW_UNSUPPORTED");
    }
    expect((await a.platform.call("POST", "/v1/verification-cases", { ...create, balance: 5 })).status).toBe(400);
  });
  it("cannot send the user back to a site that is not on the list", async () => {
    const res = await a.platform.call("POST", "/v1/verification-sessions", { case_id: ids.caseId, external_user_id: "a-user", return_url: "https://alpha.test.evil.test/" });
    expect(res.status).toBe(400);
  });
  it("stop working as soon as the key is revoked", async () => {
    const c = await w.tenant("gamma");
    const { revokeTenantKey } = await import("../src/services/tenants.js");
    expect((await c.platform.call("GET", "/v1/verification-cases")).status).toBe(200);
    await revokeTenantKey(w.app, "gamma-1");
    expect((await c.platform.call("GET", "/v1/verification-cases")).status).toBe(401);
  });
});

describe("sessions", () => {
  it("start once, within a minute, and only the newest one works", async () => {
    await a.platform.requireVerification("s-user");
    const first = (await a.platform.afterLogin("s-user"))!;
    const phone = await w.open(first);
    await expect(w.open(first)).rejects.toThrow("401");
    await phone.complete({ until: "DOCUMENT_FRONT" });
    const late = (await a.platform.afterLogin("s-user"))!;
    w.advance(60_001);
    await expect(w.open(late)).rejects.toThrow("401");

    const laptop = await w.open((await a.platform.afterLogin("s-user"))!);
    expect((await phone.get("/v1/me/verification")).status).toBe(401);
    // Nothing is lost by changing device.
    expect((await laptop.step()).type).toBe("DOCUMENT_FRONT");
    w.advance(2 * 3_600_000);
    expect((await laptop.get("/v1/me/verification")).status).toBe(401);
  });
  it("end when the platform revokes them or cancels the case", async () => {
    const c = await a.platform.requireVerification("r-user");
    const made = await a.platform.call<{ session_id: string; redirect_url: string }>("POST", "/v1/verification-sessions", { case_id: c.caseId, external_user_id: "r-user", return_url: "https://alpha.test/account" });
    const person = await w.open(made.body.redirect_url);
    expect((await a.platform.call("POST", `/v1/verification-sessions/${made.body.session_id}/revoke`)).body).toMatchObject({ status: "REVOKED" });
    expect((await person.get("/v1/me/verification")).status).toBe(401);

    const again = await w.open((await a.platform.afterLogin("r-user"))!);
    const { case_version } = (await a.platform.call<{ case_version: number }>("GET", `/v1/verification-cases/${c.caseId}`)).body;
    expect((await a.platform.call("POST", `/v1/verification-cases/${c.caseId}/cancel`, { expected_version: case_version, reason_code: "NO_LONGER_NEEDED" })).body).toMatchObject({ status: "CANCELLED" });
    expect((await again.get("/v1/me/verification")).status).toBe(401);
  });
});

describe("the review queue", () => {
  it("shows who asked for help until someone has answered, and tells the platform nothing", async () => {
    const admin = await w.admin(a.tenant, "REVIEWER", "queue@alpha.test");
    const list = async (): Promise<{ case_id: string; help_requests: number }[]> => (await admin.get("/v1/admin/cases?help=true")).body.items;
    const view = async (): Promise<{ support_requests: { id: string; handled_at: string | null }[] }> => (await admin.get(`/v1/admin/cases/${ids.caseId}`)).body;
    expect((await list()).map((c) => c.case_id)).toEqual([ids.caseId]);
    expect(JSON.stringify((await a.platform.call("GET", `/v1/verification-cases/${ids.caseId}`)).body)).not.toMatch(/CONCERN|help/);
    for (const s of (await view()).support_requests) expect((await admin.post(`/v1/admin/support-requests/${s.id}/handled`)).status).toBe(204);
    expect(await list()).toEqual([]);
    expect((await admin.get("/v1/admin/cases?status=UNDER_REVIEW&limit=1")).body.items[0].case_id).toBe(ids.caseId);
  });
});

describe("reviewer sign-in", () => {
  it("locks after five wrong tries and never accepts a code twice", async () => {
    const { totp } = await import("../src/core/crypto.js");
    const { createAdmin } = await import("../src/services/admins.js");
    const secret = Buffer.alloc(20, 7);
    await createAdmin(w.app, a.tenant, { email: "Lock@alpha.test", name: "Lock", role: "REVIEWER", password: "a long password" }, secret);
    const code = (): string => totp(secret, Math.floor(w.time.getTime() / 30_000));
    const used = code();
    const ok = await w.signIn("lock@alpha.test", "a long password", used);
    expect(cookieOf(ok)).toMatch(/^__Host-kyc_admin=/);
    expect((await w.signIn("lock@alpha.test", "a long password", used)).status).toBe(401);
    w.advance(61_000);
    for (let i = 0; i < 4; i++) expect((await w.signIn("lock@alpha.test", "wrong", code())).status).toBe(401);
    w.advance(61_000);
    expect((await w.signIn("lock@alpha.test", "a long password", code())).status).toBe(401);
    w.advance(15 * 60_000);
    expect((await w.signIn("lock@alpha.test", "a long password", code())).status).toBe(204);
  });
  it("limits guessing from one address", async () => {
    const answers = [];
    for (let i = 0; i < 11; i++) answers.push((await w.signIn("nobody@alpha.test", "x", "000000")).status);
    expect(answers.filter((s) => s === 401)).toHaveLength(10);
    expect(answers.at(-1)).toBe(429);
  });
  it("ends at sign-out", async () => {
    const admin = await w.admin(a.tenant, "REVIEWER", "out@alpha.test");
    expect((await admin.get("/v1/admin/me")).body).toMatchObject({ role: "REVIEWER", may: { decide: true, operate: false } });
    expect((await admin.post("/v1/admin/sign-out")).status).toBe(204);
    expect((await admin.get("/v1/admin/me")).status).toBe(401);
  });
});
