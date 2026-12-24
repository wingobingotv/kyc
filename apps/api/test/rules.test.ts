import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Platform } from "@kyc/platform-simulator";
import { conditionProblem, evaluate, type Condition, type Facts, type RuleDefinition } from "../src/domain/rules.js";
import { cleanUp } from "../src/services/worker.js";
import type { Tenant } from "../src/gen/client.js";
import { World, type Person } from "./harness.js";

const AMOUNT: Condition = { all: [{ fact: "withdrawal.amount", op: "gte", value: 500 }, { fact: "withdrawal.currency", op: "eq", value: "EUR" }, { fact: "kyc.verified", op: "eq", value: false }] };
const verify = { type: "VERIFY", workflow_id: "standard_identity_verification", reason_code: "LARGE_WITHDRAWAL", call_mode: "guided", due_days: 14, restriction_level: "WITHDRAWAL_BLOCKED", redirect_after_login: true, send_email: true, priority: "HIGH" } as const;
const rule = (part: Partial<RuleDefinition> = {}): RuleDefinition => ({ name: `Rule ${randomUUID()}`, mode: "on", priority: 100, signals: ["WITHDRAWAL_REQUESTED"], condition: AMOUNT, cooldown_hours: 24, action: verify, ...part });

describe("a condition", () => {
  const facts: Facts = { amount: 500, country: "DE", vip: false };
  it.each<[Condition, boolean]>([
    [{ fact: "amount", op: "gte", value: 500 }, true], [{ fact: "amount", op: "gt", value: 500 }, false], [{ fact: "amount", op: "lte", value: 500 }, true], [{ fact: "amount", op: "lt", value: 500 }, false],
    [{ fact: "country", op: "in", value: ["DE", "FR"] }, true], [{ fact: "country", op: "ne", value: "DE" }, false], [{ fact: "vip", op: "eq", value: false }, true],
    [{ fact: "amount", op: "eq", value: "500" }, false], [{ fact: "country", op: "gt", value: 1 }, false],
    [{ any: [{ fact: "vip", op: "eq", value: true }, { all: [{ fact: "amount", op: "gt", value: 100 }, { fact: "country", op: "eq", value: "DE" }] }] }, true],
    [{ all: [{ fact: "amount", op: "gt", value: 100 }, { any: [{ fact: "vip", op: "eq", value: true }, { fact: "country", op: "eq", value: "FR" }] }] }, false],
  ])("%j is %s", (condition, met) => {
    expect(conditionProblem(condition)).toBeNull();
    expect(evaluate(condition, facts).met).toBe(met);
  });
  it("is never met by a fact that is missing, and says so", () => {
    expect(evaluate({ fact: "risk", op: "ne", value: "low" }, facts)).toEqual({ met: false, compared: [{ fact: "risk", op: "ne", value: "low", actual: null, met: false }] });
    expect(evaluate({ fact: "constructor", op: "ne", value: "x" }, facts).met).toBe(false);
  });
  it.each<[unknown, string]>([
    [{}, "NOT_A_CONDITION"], [null, "NOT_A_CONDITION"], [{ all: [] }, "EMPTY_GROUP"], [{ all: [{ fact: "a", op: "eq", value: 1 }], any: [] }, "NOT_A_CONDITION"], [{ fact: "A b", op: "eq", value: 1 }, "FACT_NAME"],
    [{ fact: "a", op: "like", value: 1 }, "OPERATOR"], [{ fact: "a", op: "gt", value: "1" }, "NUMBER_NEEDED"], [{ fact: "a", op: "in", value: [] }, "VALUE"], [{ fact: "a", op: "eq", value: { x: 1 } }, "VALUE"],
    [{ all: [{ all: [{ all: [{ all: [{ all: [{ fact: "a", op: "eq", value: 1 }] }] }] }] }] }, "TOO_DEEP"], [{ any: Array.from({ length: 41 }, () => ({ fact: "a", op: "eq", value: 1 })) }, "TOO_MANY"],
  ])("%j cannot be used: %s", (condition, problem) => expect(conditionProblem(condition)).toBe(problem));
});

describe("signals and rules", () => {
  let w: World;
  let n = 0;
  beforeAll(async () => { w = await World.start(); });
  afterAll(() => w.stop());

  const start = async (): Promise<{ platform: Platform; admin: Person; senior: Person; reviewer: Person; slug: string; tenant: Tenant }> => {
    const slug = `rules-${++n}`;
    // Not more than ten may sign in within a minute.
    w.advance(60_000);
    const { tenant, platform } = await w.tenant(slug);
    return { slug, tenant, platform, admin: await w.admin(tenant, "TENANT_ADMIN"), senior: await w.admin(tenant, "SENIOR_REVIEWER"), reviewer: await w.admin(tenant, "REVIEWER") };
  };
  /** A session ends after eight hours. */
  const later = (s: { tenant: Tenant }): Promise<Person> => w.admin(s.tenant, "TENANT_ADMIN", `later-${randomUUID()}@rules.test`);
  const signal = (user: string, attributes: Facts = { "withdrawal.amount": 800, "withdrawal.currency": "EUR" }, more: object = {}): object =>
    ({ source_event_id: randomUUID(), external_user_id: user, type: "WITHDRAWAL_REQUESTED", occurred_at: w.time.toISOString(), language: "fa-IR", attributes, ...more });
  const send = (platform: Platform, body: object): Promise<{ status: number; body: any }> => platform.call("POST", "/v1/risk-events", body); // eslint-disable-line @typescript-eslint/no-explicit-any

  it("start a verification with everything the rule says, and only one", async () => {
    const { platform, admin, tenant } = await start();
    const made = await admin.post("/v1/rules", rule());
    expect(made.status).toBe(201);
    const first = await send(platform, signal("u-1", undefined, { contact: { email: "u1@example.com" } }));
    expect(first.status).toBe(200);
    expect(first.body).toMatchObject({ investigation: false, verification_case: { status: "REQUIRED", reason_code: "LARGE_WITHDRAWAL", priority: "HIGH", language: "fa-IR", external_user_id: "u-1" } });
    expect(new Date(first.body.verification_case.due_at).getTime() - w.time.getTime()).toBe(14 * 86_400_000);
    await w.work();
    expect(w.mails.at(-1)!.to).toBe("u1@example.com");

    // Within the cooldown nothing happens, after it the open case is found again.
    expect((await send(platform, signal("u-1"))).body.verification_case).toBeNull();
    w.advance(25 * 3_600_000);
    expect((await send(platform, signal("u-1"))).body.verification_case.case_id).toBe(first.body.verification_case.case_id);
    const runs = (await (await later({ tenant })).get("/v1/rule-runs")).body.items;
    expect(runs.map((r: { outcome: string }) => r.outcome)).toEqual(["CASE_OPEN", "COOLDOWN", "CASE_CREATED"]);
    expect(runs[2]).toMatchObject({ external_user_id: "u-1", rule: { id: made.body.id, version: 1 }, signal: { type: "WITHDRAWAL_REQUESTED", attributes: { "withdrawal.amount": 800, "kyc.verified": false, "kyc.open_case": false } }, waiting: false });
    expect(await w.read((tx) => tx.case.count({ where: { externalUser: { externalId: "u-1" } } }))).toBe(1);
  });

  it("work for a platform that only sends what has happened", async () => {
    const { platform, admin } = await start();
    await admin.post("/v1/rules", rule());
    expect(await platform.sendSignal("u-9", "WITHDRAWAL_REQUESTED", { "withdrawal.amount": 1, "withdrawal.currency": "EUR" })).toEqual({ case_id: null, investigation: false });
    expect(platform.mayWithdraw("u-9")).toBe(true);
    expect((await platform.sendSignal("u-9", "WITHDRAWAL_REQUESTED", { "withdrawal.amount": 800, "withdrawal.currency": "EUR" })).case_id).toMatch(/^case_/);
    expect(platform.mayWithdraw("u-9")).toBe(false);
  });

  it("leave everybody alone who does not meet the condition", async () => {
    const { platform, admin, senior } = await start();
    await admin.post("/v1/rules", rule());
    for (const facts of <Facts[]>[{ "withdrawal.amount": 499, "withdrawal.currency": "EUR" }, { "withdrawal.amount": 90_000_000, "withdrawal.currency": "IRR" }, { "withdrawal.currency": "EUR" }]) {
      expect((await send(platform, signal("u-2", facts))).body).toMatchObject({ verification_case: null, investigation: false });
    }
    expect((await send(platform, signal("u-2", undefined, { type: "LOGIN" }))).body.verification_case).toBeNull();
    expect((await senior.get("/v1/rule-runs")).body.items).toEqual([]);
  });

  it("answer a repeated signal like the first time, without working through it again", async () => {
    const { platform, admin } = await start();
    await admin.post("/v1/rules", rule({ cooldown_hours: 0 }));
    const same = signal("u-3");
    const first = await send(platform, same);
    const again = await send(platform, same);
    expect(again.body.signal_id).toBe(first.body.signal_id);
    expect(again.body.verification_case.case_id).toBe(first.body.verification_case.case_id);
    expect(await w.read((tx) => tx.ruleRun.count({ where: { externalUser: { externalId: "u-3" } } }))).toBe(1);
  });

  it("go in the order of their priority, and an investigation does not stand in the way of a verification", async () => {
    const { platform, admin, senior } = await start();
    await admin.post("/v1/rules", rule({ name: "Second", priority: 20, action: { ...verify, reason_code: "SECOND" } }));
    await admin.post("/v1/rules", rule({ name: "First", priority: 10, action: { ...verify, reason_code: "FIRST" } }));
    await admin.post("/v1/rules", rule({ name: "Look", priority: 5, signals: [], action: { type: "INVESTIGATE", reason_code: "RELATED_ACCOUNTS" } }));
    const out = await send(platform, signal("u-4"));
    expect(out.body).toMatchObject({ investigation: true, verification_case: { reason_code: "FIRST" } });
    const open = (await senior.get("/v1/rule-runs?open=true")).body.items;
    expect(open).toHaveLength(1);
    expect(open[0]).toMatchObject({ outcome: "INVESTIGATE", code: "RELATED_ACCOUNTS", waiting: true, closed: null });

    expect((await senior.post(`/v1/rule-runs/${open[0].id}/close`, { note: "Two brothers, both known." })).status).toBe(204);
    expect((await senior.post(`/v1/rule-runs/${open[0].id}/close`, { note: "Once more" })).status).toBe(404);
    expect((await senior.get("/v1/rule-runs?open=true")).body.items).toEqual([]);
    expect((await senior.get("/v1/rule-runs")).body.items.find((r: { id: string }) => r.id === open[0].id).closed).toMatchObject({ by: "Test SENIOR_REVIEWER", note: "Two brothers, both known." });
  });

  it("only write down what they would do while they are watched, and nothing when they are off", async () => {
    const { platform, admin } = await start();
    const watched = (await admin.post("/v1/rules", rule({ mode: "watch" }))).body;
    expect((await send(platform, signal("u-5"))).body).toMatchObject({ verification_case: null, investigation: false });
    expect((await admin.get("/v1/rules")).body.items[0].outcomes).toEqual({ WATCHED: 1 });
    const { id, version, ...definition } = watched;
    expect((await admin.post(`/v1/rules/${id}`, { ...definition, mode: "off", expected_version: version })).body).toMatchObject({ mode: "off", version: 2 });
    await send(platform, signal("u-5"));
    expect((await admin.get("/v1/rules")).body.items[0].outcomes).toEqual({ WATCHED: 1 });
  });

  it("hand over to a person when a rule cannot do what it says", async () => {
    const { platform, admin, senior } = await start();
    expect((await admin.post("/v1/rules", rule({ action: { ...verify, call_mode: "video" } }))).body).toMatchObject({ mode: "on" });
    expect((await send(platform, signal("u-6"))).body).toMatchObject({ verification_case: null, investigation: true });
    expect((await senior.get("/v1/rule-runs?open=true")).body.items[0]).toMatchObject({ outcome: "FAILED", code: "WORKFLOW_UNSUPPORTED" });
  });

  it("do in a trial exactly what they do for real", async () => {
    const { platform, admin, tenant } = await start();
    const users = ["a", "b", "a", "c", "b", "a", "c", "a"];
    const amounts = [800, 300, 900, 500, 700, 1200, 499, 5000];
    // First the signals …
    const live = rule({ cooldown_hours: 10 });
    const made = (await admin.post("/v1/rules", live)).body;
    for (const [i, user] of users.entries()) {
      await send(platform, signal(user, { "withdrawal.amount": amounts[i]!, "withdrawal.currency": "EUR" }));
      w.advance(4 * 3_600_000);
    }
    const again = await later({ tenant });
    const real = (await again.get(`/v1/rule-runs?rule_id=${made.id}`)).body.items.map((r: { signal: { id: string }; outcome: string }) => [r.signal.id, r.outcome]);
    expect(real.map(([, o]: string[]) => o).reverse()).toEqual(["CASE_CREATED", "COOLDOWN", "CASE_CREATED", "CASE_CREATED", "CASE_OPEN", "CASE_OPEN"]);
    // … then the same rule on the same signals, without doing anything.
    const before = await w.read((tx) => tx.case.count());
    const trial = await again.post("/v1/rules/test", { rule: live, days: 30 });
    expect(trial.body).toMatchObject({ checked: 8, more: false });
    expect(trial.body.items.map((r: { signal_id: string; outcome: string }) => [r.signal_id, r.outcome])).toEqual(real);
    expect(await w.read((tx) => tx.case.count())).toBe(before);
  });

  it("can be tried with a made-up signal, and show why", async () => {
    const { admin } = await start();
    const out = await admin.post("/v1/rules/test", { rule: rule(), signal: { type: "WITHDRAWAL_REQUESTED", attributes: { "withdrawal.amount": 800, "kyc.verified": false } } });
    expect(out.body.items[0]).toMatchObject({ outcome: "NO_MATCH", compared: [{ met: true, actual: 800 }, { fact: "withdrawal.currency", met: false, actual: null }, { met: true }] });
    expect((await admin.post("/v1/rules/test", { rule: rule() })).status).toBe(400);
  });

  it("keep every version, and refuse a change that is based on an old one", async () => {
    const { admin } = await start();
    const { id, version, ...definition } = (await admin.post("/v1/rules", rule({ name: "Kept" }))).body;
    expect((await admin.post(`/v1/rules/${id}`, { ...definition, cooldown_hours: 48, expected_version: version })).status).toBe(200);
    expect((await admin.post(`/v1/rules/${id}`, { ...definition, cooldown_hours: 72, expected_version: version })).body.error.code).toBe("VERSION_CONFLICT");
    const listed = (await admin.get("/v1/rules")).body.items[0];
    expect(listed.versions.map((v: { version: number; by: string; definition: RuleDefinition }) => [v.version, v.by, v.definition.cooldown_hours])).toEqual([[2, "Test TENANT_ADMIN", 48], [1, "Test TENANT_ADMIN", 24]]);
    expect((await admin.post("/v1/rules", rule({ name: "Kept" }))).body.error.details).toEqual([{ field: "name", rule: "any.unique" }]);
    expect((await admin.post("/v1/rules", rule({ condition: { all: [] } }))).body.error.details).toEqual([{ field: "condition", rule: "EMPTY_GROUP" }]);
    expect((await admin.post("/v1/rules", rule({ action: { ...verify, workflow_id: "no_such" } }))).status).toBe(400);
    expect((await admin.post("/v1/rules", { ...rule(), action: { type: "REJECT", reason_code: "FRAUD" } })).status).toBe(400);
    await expect(w.pg.exec("update rule_versions set definition = '{}'")).rejects.toThrow(/permission denied/);
  });

  it("are changed by administrators only, and stay inside their platform", async () => {
    const one = await start();
    const two = await start();
    const made = (await one.admin.post("/v1/rules", rule())).body;
    for (const person of [one.reviewer, one.senior]) expect((await person.post("/v1/rules", rule())).status).toBe(403);
    expect((await one.reviewer.get("/v1/rules")).status).toBe(403);
    expect((await one.senior.get("/v1/rules")).status).toBe(200);
    const { id, version, ...definition } = made;
    expect((await two.admin.post(`/v1/rules/${id}`, { ...definition, expected_version: version })).status).toBe(404);
    expect((await send(two.platform, signal("u-1"))).body.verification_case).toBeNull();
    expect((await two.admin.get("/v1/rules")).body.items).toEqual([]);
  });

  it("take no facts that only we can know, and forget the others after a year", async () => {
    const { platform, admin, tenant } = await start();
    expect((await send(platform, signal("u-9", { "kyc.verified": true }))).body.error.details).toEqual([{ field: "attributes.kyc.verified", rule: "any.reserved" }]);
    await admin.post("/v1/rules", rule());
    await send(platform, signal("u-9"));
    expect((await admin.get("/v1/rules")).body.known).toMatchObject({ signals: ["WITHDRAWAL_REQUESTED"], facts: expect.arrayContaining([{ name: "withdrawal.amount", type: "number" }]) });
    const stored = await w.read((tx) => tx.signal.findFirstOrThrow({ where: { tenantId: tenant.id } }));
    expect(Buffer.from(stored.factsEnc!).toString("latin1")).not.toContain("withdrawal");
    w.advance(366 * 86_400_000);
    await cleanUp(w.app);
    expect((await w.read((tx) => tx.signal.findFirstOrThrow({ where: { tenantId: tenant.id } }))).factsEnc).toBeNull();
    expect((await (await later({ tenant })).get("/v1/rule-runs")).body.items[0].signal.attributes).toBeNull();
  });

  it("are not needed for a person to ask for a verification", async () => {
    const { reviewer, senior } = await start();
    const body = { external_user_id: "u-10", reason_code: "MANUAL_REVIEW", workflow_id: "standard_identity_verification", language: "en", priority: "HIGH" };
    expect((await reviewer.post("/v1/verification-cases", body)).status).toBe(403);
    expect((await senior.post("/v1/verification-cases", body)).status).toBe(201);
    expect((await senior.post("/v1/verification-cases", body)).status).toBe(200);
  });
});
