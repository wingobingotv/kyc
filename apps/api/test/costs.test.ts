import type { Platform } from "@kyc/platform-simulator";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { publicId } from "../src/core/app.js";
import { uuid } from "../src/core/crypto.js";
import type { Tenant } from "../src/gen/client.js";
import { costOf, watchBudgets } from "../src/services/costs.js";
import { World, type Person } from "./harness.js";

let w: World;
let tenant: Tenant;
let platform: Platform;
let manager: Person;
let caseId: string;

beforeAll(async () => {
  w = await World.start();
  ({ tenant, platform } = await w.tenant("alpha"));
  await platform.requireVerification("one");
  ({ id: caseId } = await w.read((tx) => tx.case.findFirstOrThrow()));
});
afterAll(() => w.stop());
beforeEach(async () => {
  w.advance(61_000);
  manager = await w.admin(tenant, "TENANT_ADMIN", `m${w.time.getTime()}@alpha.test`);
});

const use = (provider: string, model: string, unit: string, amount: number): Promise<unknown> => w.read((tx) => tx.usageRecord.create({ data: { id: uuid(), tenantId: tenant.id, caseId, provider, model, unit, amount, createdAt: w.time } }));
const price = async (body: object): Promise<number> => (await manager.post("/v1/admin/prices", { provider: "google", model: null, unit: "LLM_INPUT_TOKENS", price: 1, valid_from: "2020-01-01", ...body })).status;
const period = (): string => `from=${new Date(w.time.getTime() - 86_400_000).toISOString()}&to=${new Date(w.time.getTime() + 86_400_000).toISOString()}`;
const costs = async (): Promise<any> => (await manager.get(`/v1/admin/costs?${period()}`)).body; // eslint-disable-line @typescript-eslint/no-explicit-any

describe("the price of the day", () => {
  const p = (model: string, value: number, from: string): { provider: string; model: string; unit: string; price: number; validFrom: Date } => ({ provider: "google", model, unit: "LLM_INPUT_TOKENS", price: value, validFrom: new Date(from) });
  const used = { provider: "google", model: "quick", unit: "LLM_INPUT_TOKENS" as const, amount: 2_000_000, day: "2026-06-15" };
  it.each([
    ["none", [], null],
    ["not valid yet", [p("", 1, "2026-06-16")], null],
    ["from this day on", [p("", 1, "2026-06-15")], 2],
    ["the latest", [p("", 1, "2026-01-01"), p("", 3, "2026-05-01")], 6],
    ["the model's own before the general one", [p("quick", 5, "2026-01-01"), p("", 3, "2026-05-01")], 10],
    ["another model's", [p("slow", 5, "2026-01-01")], null],
    ["free is a price", [p("", 0, "2026-01-01")], 0],
  ])("%s", (_name, prices, cost) => expect(costOf(used, prices)).toBe(cost));
});

describe("costs", () => {
  it("say which price is missing instead of leaving it out", async () => {
    await use("google", "quick", "LLM_INPUT_TOKENS", 500_000);
    await use("azure", "standard", "TTS_CHARACTERS", 2000);
    expect(await price({ price: 2 })).toBe(204);
    const now = await costs();
    expect(now.total).toEqual({ cost: 1, missing: true });
    expect(now.per_case).toBeNull();
    expect(now.lines).toEqual(expect.arrayContaining([expect.objectContaining({ provider: "google", amount: 500_000, cost: 1 }), expect.objectContaining({ provider: "azure", amount: 2000, cost: null })]));
    expect(await price({ provider: "azure", unit: "TTS_CHARACTERS", price: 0.02 })).toBe(204);
    expect(await costs()).toMatchObject({ total: { cost: 1.04, missing: false }, per_case: 1.04, cases: 1, days: [{ cost: 1.04 }], most: [{ case_id: publicId("case", caseId), cost: 1.04 }] });
  });
  it("correct a price of the same day, and are there for one case", async () => {
    expect(await price({ price: 4 })).toBe(204);
    expect((await manager.get("/v1/admin/prices")).body.filter((p: { provider: string }) => p.provider === "google")).toEqual([{ provider: "google", model: null, unit: "LLM_INPUT_TOKENS", price: 4, per: 1_000_000, valid_from: "2020-01-01" }]);
    expect((await manager.get(`/v1/admin/cases/${publicId("case", caseId)}/costs`)).body).toMatchObject({ currency: "EUR", total: { cost: 2.04, missing: false } });
    expect((await (await w.admin(tenant, "REVIEWER")).get(`/v1/admin/costs?${period()}`)).status).toBe(403);
  });
  it("warn at 80 and at 100 percent, once each, and stop nothing", async () => {
    const mails = (): number => w.mails.filter((m) => m.subject.includes("budget")).length;
    const people = await w.read((tx) => tx.admin.count({ where: { role: "TENANT_ADMIN" } }));
    expect((await manager.post("/v1/admin/costs/settings", { currency: "USD", monthly_budget: 2.5, monthly_fixed: null })).status).toBe(204);
    await watchBudgets(w.app);
    await watchBudgets(w.app);
    expect(mails()).toBe(people);
    expect(w.mails.at(-1)).toMatchObject({ subject: "Platform alpha: 80% of the monthly budget is used" });
    expect(w.mails.at(-1)!.text).toContain("۸۰٪");
    await use("google", "quick2", "LLM_INPUT_TOKENS", 500_000);
    await watchBudgets(w.app);
    await watchBudgets(w.app);
    expect(mails()).toBe(2 * people);
    expect((await costs()).month).toMatchObject({ cost: 4.04 });
    expect((await platform.call("POST", "/v1/verification-cases", { external_user_id: "two", reason_code: "TEST_CASE", workflow_id: "standard_identity_verification", language: "en" })).status).toBe(201);
  });
});
