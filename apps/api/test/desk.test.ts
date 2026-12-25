import { afterAll, beforeAll, expect, it } from "vitest";
import type { Platform } from "@kyc/platform-simulator";
import type { Tenant } from "../src/gen/client.js";
import { World, type Person } from "./harness.js";

let w: World;
let tenant: Tenant;
let platform: Platform;
let [reviewer, other, senior, manager, compliance]: Person[] = [];
beforeAll(async () => {
  w = await World.start();
  ({ tenant, platform } = await w.tenant("desk"));
  [reviewer, other, senior, manager, compliance] = [
    await w.admin(tenant, "REVIEWER"), await w.admin(tenant, "REVIEWER", "other@desk.test"), await w.admin(tenant, "SENIOR_REVIEWER"), await w.admin(tenant, "TENANT_ADMIN"), await w.admin(tenant, "COMPLIANCE"),
  ];
});
afterAll(() => w.stop());

const make = async (user: string, more: object = {}): Promise<string> =>
  (await platform.call<{ case_id: string }>("POST", "/v1/verification-cases", { external_user_id: user, reason_code: "MANUAL_REVIEW", workflow_id: "standard_identity_verification", language: "en", ...more })).body.case_id;
/** A case that waits for its decision, with its version. */
const submitted = async (user: string): Promise<{ id: string; version: number }> => {
  const { caseId } = await platform.requireVerification(user);
  await (await w.open((await platform.afterLogin(user))!)).complete();
  await w.work();
  const c = (await senior!.get(`/v1/verification-cases/${caseId}`)).body;
  expect(c.status).toBe("UNDER_REVIEW");
  return { id: caseId, version: c.case_version };
};
const list = async (query: string, who = senior!): Promise<string[]> => (await who.get(`/v1/admin/cases?${query}`)).body.items.map((c: { external_user_id: string }) => c.external_user_id);
const reviewerId = async (name: "REVIEWER" | "SENIOR_REVIEWER", nth = 0): Promise<string> => (await senior!.get("/v1/admin/case-filters")).body.reviewers.filter((r: { role: string }) => r.role === name)[nth].id;

it("lists urgent cases first and then the ones that wait longest, over several pages", async () => {
  for (const [user, priority] of [["q-1", "LOW"], ["q-2", "NORMAL"], ["q-3", "HIGH"], ["q-4", "NORMAL"], ["q-5", "HIGH"]]) await make(user!, { priority, reason_code: "QUEUE_ORDER" });
  const seen: string[] = [];
  let cursor = "";
  do {
    const page = (await senior!.get(`/v1/admin/cases?reason=QUEUE_ORDER&limit=2${cursor && `&cursor=${cursor}`}`)).body;
    seen.push(...page.items.map((c: { external_user_id: string }) => c.external_user_id));
    cursor = page.next_cursor ?? "";
  } while (cursor);
  expect(seen).toEqual(["q-3", "q-5", "q-2", "q-4", "q-1"]);
  expect(await list("reason=QUEUE_ORDER&priority=HIGH")).toEqual(["q-3", "q-5"]);
});

it("lets a reviewer take a case and give it back, and only a senior or an administrator give it to someone", async () => {
  const id = await make("a-1");
  const at = `/v1/admin/cases/${id}`;
  expect((await reviewer!.post(`${at}/assign`, { admin_id: "me" })).status).toBe(204);
  expect((await reviewer!.get(`${at}/handling`)).body).toMatchObject({ assigned_to: { name: "Test REVIEWER", me: true }, escalated: null });
  expect(await list("reviewer=me", reviewer)).toEqual(["a-1"]);
  expect(await list("reviewer=me", other)).toEqual([]);
  expect(await list("reviewer=none")).not.toContain("a-1");
  expect((await other!.post(`${at}/assign`, { admin_id: "me" })).status).toBe(403);
  expect((await other!.post(`${at}/assign`, { admin_id: null })).status).toBe(403);
  expect((await manager!.post(`${at}/assign`, { admin_id: await reviewerId("REVIEWER", 1) })).status).toBe(204);
  expect((await compliance!.post(`${at}/assign`, { admin_id: "me" })).status).toBe(403);
  // An administrator runs the platform and decides about nobody.
  expect((await manager!.post(`${at}/assign`, { admin_id: "me" })).status).toBe(400);
  expect((await manager!.post(`${at}/assign`, { admin_id: null })).status).toBe(204);
});

it("leaves the decision of an escalated case to a senior reviewer", async () => {
  const { id, version } = await submitted("e-1");
  const at = `/v1/admin/cases/${id}`;
  await reviewer!.post(`${at}/assign`, { admin_id: "me" });
  expect((await reviewer!.post(`${at}/escalate`, { reason_code: "UNSURE_PERSON" })).status).toBe(204);
  expect((await reviewer!.post(`${at}/escalate`, { reason_code: "UNSURE_PERSON" })).status).toBe(409);
  // It is free again, so that it does not wait with someone who may not decide.
  expect((await senior!.get(`${at}/handling`)).body).toMatchObject({ assigned_to: null, escalated: { by: "Test REVIEWER", reason_code: "UNSURE_PERSON" } });
  expect((await reviewer!.post(`${at}/assign`, { admin_id: "me" })).body.error.code).toBe("CASE_ESCALATED");
  expect(await list("escalated=true")).toEqual(["e-1"]);
  const decision = { expected_version: version, reason_code: "DOCUMENTS_CONFIRMED" };
  for (const [path, body] of [["approve", decision], ["reject", decision], ["resubmission", { expected_version: version, steps: [{ type: "DOCUMENT_FRONT", reason_code: "GLARE" }] }]] as const) {
    expect((await reviewer!.post(`/v1/verification-cases/${id}/${path}`, body)).body.error.code).toBe("CASE_ESCALATED");
  }
  expect((await reviewer!.post(`${at}/escalate`, { reason_code: null })).status).toBe(403);
  expect((await senior!.post(`/v1/verification-cases/${id}/approve`, decision)).status).toBe(200);
  expect((await senior!.post(`${at}/assign`, { admin_id: "me" })).status).toBe(409);
});

it("lets a senior reviewer hand an escalated case back", async () => {
  const { id, version } = await submitted("e-2");
  await reviewer!.post(`/v1/admin/cases/${id}/escalate`, { reason_code: "OTHER" });
  expect((await senior!.post(`/v1/admin/cases/${id}/escalate`, { reason_code: null })).status).toBe(204);
  expect((await reviewer!.post(`/v1/verification-cases/${id}/approve`, { expected_version: version, reason_code: "DOCUMENTS_CONFIRMED" })).status).toBe(200);
});

it("counts exactly the cases that the list shows", async () => {
  w.advance(60_000);
  const from = w.time.toISOString();
  w.advance(1000);
  await make("n-1");
  await submitted("n-2");
  const seen = await list(`from=${from}`);
  expect(seen).toHaveLength(2);
  const numbers = (await senior!.get(`/v1/admin/overview?from=${from}`)).body;
  expect(numbers).toMatchObject({ total: 2, submitted: 1, by_status: { REQUIRED: 1, UNDER_REVIEW: 1, APPROVED: 0 }, median_seconds_to_decide: null, calls: { chat: 0, voice: 0, video: 0, seconds: 0 }, recordings: { complete: 0, failed: 0 } });
  expect(numbers.median_seconds_to_submit).toBeGreaterThanOrEqual(0);
  expect((await senior!.get(`/v1/admin/overview?from=${from}&country=IR`)).body.total).toBe(1);
  expect((await senior!.get(`/v1/admin/overview?from=${from}&country=DE`)).body.total).toBe(0);
  expect((await senior!.get(`/v1/admin/overview?to=${from}&reason=QUEUE_ORDER`)).body.total).toBe(5);
});
