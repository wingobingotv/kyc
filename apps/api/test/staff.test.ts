import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { totp } from "../src/core/crypto.js";
import type { Tx } from "../src/core/app.js";
import type { Tenant } from "../src/gen/client.js";
import { checkAudit } from "../src/services/staff.js";
import { World, type Person } from "./harness.js";

let w: World;
let tenant: Tenant;
let manager: Person;
beforeAll(async () => {
  w = await World.start();
  ({ tenant } = await w.tenant("alpha"));
  await w.tenant("beta");
});
afterAll(() => w.stop());
beforeEach(async () => {
  w.advance(61_000);
  manager = await w.admin(tenant, "TENANT_ADMIN", `m${w.time.getTime()}@alpha.test`);
});
interface Access { id: string; password: string; authenticator: string }
const add = async (email: string, role = "REVIEWER"): Promise<{ status: number; body: Access }> => manager.post("/v1/admin/staff", { name: "Rita", email, role });
const signIn = async (email: string, a: Access): Promise<number> => (await w.signIn(email, a.password, totp(unbase32(new URL(a.authenticator).searchParams.get("secret")!), Math.floor(w.time.getTime() / 30_000)))).status;
function unbase32(s: string): Buffer {
  const bits = [...s].map((c) => "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567".indexOf(c).toString(2).padStart(5, "0")).join("");
  return Buffer.from(bits.match(/.{8}/g)!.map((b) => Number.parseInt(b, 2)));
}
const list = async (): Promise<any[]> => (await manager.get("/v1/admin/staff")).body; // eslint-disable-line @typescript-eslint/no-explicit-any

describe("accounts", () => {
  it("open with what was shown once", async () => {
    const made = await add("Rita@alpha.test");
    expect(made.status).toBe(201);
    expect(await signIn("rita@alpha.test", made.body)).toBe(204);
    expect(JSON.stringify(await list())).not.toContain(made.body.password);
    expect((await list()).find((a) => a.email === "rita@alpha.test")).toMatchObject({ role: "REVIEWER", active: true, me: false });
    expect((await add("rita@alpha.test")).status).toBe(400);
  });
  it("say nothing about an address of another platform", async () => {
    const beta = await w.read((tx) => tx.tenant.findFirstOrThrow({ where: { slug: "beta" } }));
    await w.admin(beta, "REVIEWER", "both@beta.test");
    const [there, here] = [await add("both@beta.test"), await add("rita@alpha.test")];
    expect([there.status, { ...there.body, error: { ...(there.body as unknown as { error: object }).error, request_id: "" } }]).toEqual([here.status, { ...here.body, error: { ...(here.body as unknown as { error: object }).error, request_id: "" } }]);
  });
  it("end at once when they are closed, and their cases go back to everyone", async () => {
    const { body } = await add("leaving@alpha.test");
    const person = (await list()).find((a) => a.email === "leaving@alpha.test");
    expect((await manager.post(`/v1/admin/staff/${person.id}`, { role: "REVIEWER", active: false })).status).toBe(204);
    expect(await signIn("leaving@alpha.test", body)).toBe(401);
    expect((await manager.post(`/v1/admin/staff/${person.id}`, { role: "REVIEWER", active: true })).status).toBe(204);
    w.advance(31_000);
    expect(await signIn("leaving@alpha.test", body)).toBe(204);
  });
  it("get a new password and authenticator, and the old ones stop", async () => {
    const { body } = await add("lost@alpha.test");
    const again = (await manager.post(`/v1/admin/staff/${body.id}/access`)).body as Access;
    expect(await signIn("lost@alpha.test", body)).toBe(401);
    expect(await signIn("lost@alpha.test", again)).toBe(204);
  });
  it("cannot be changed by their owner, so that an administrator is always left", async () => {
    const me = (await list()).find((a) => a.me);
    expect((await manager.post(`/v1/admin/staff/${me.id}`, { role: "TENANT_ADMIN", active: false })).status).toBe(409);
    expect((await manager.post(`/v1/admin/staff/${me.id}/access`)).status).toBe(409);
  });
});

describe("the audit log", () => {
  it("can be searched, and names who did it", async () => {
    const compliance = await w.admin(tenant, "COMPLIANCE");
    const { items } = (await compliance.get("/v1/admin/audit?action=admin.renew_access")).body;
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ actor_type: "admin", action: "admin.renew_access", target_type: "admin", by: expect.any(String) });
    expect((await compliance.get("/v1/admin/audit/filters")).body.actions).toContain("admin.create");
    const first = (await compliance.get("/v1/admin/audit?limit=2")).body;
    const second = (await compliance.get(`/v1/admin/audit?limit=2&cursor=${first.next_cursor}`)).body;
    expect(second.items[0].seq).toBe(first.items[1].seq - 1);
    expect((await manager.get("/v1/admin/audit")).status).toBe(403);
  });
  it("shows when somebody changed or removed an entry", async () => {
    const compliance = await w.admin(tenant, "COMPLIANCE", "c2@alpha.test");
    expect((await compliance.post("/v1/admin/audit/check")).body).toMatchObject({ broken_at: null });
    // The database lets nobody change an entry. So the check gets a copy that differs from the real log.
    const [rows, head] = await w.read(async (tx) => [await tx.auditEvent.findMany({ where: { tenantId: tenant.id }, orderBy: { seq: "asc" } }), await tx.auditHead.findUnique({ where: { tenantId: tenant.id } })] as const);
    const check = (copy: typeof rows): Promise<object> => checkAudit({ auditHead: { findUnique: async () => head }, auditEvent: { findMany: async () => copy } } as unknown as Tx, tenant);
    expect(await check(rows)).toEqual({ entries: rows.length, broken_at: null });
    expect(await check(rows.map((r) => (r.seq === 3 ? { ...r, targetId: "someone-else" } : r)))).toMatchObject({ broken_at: 3 });
    expect(await check(rows.filter((r) => r.seq !== 5))).toMatchObject({ broken_at: 5 });
    expect(await check(rows.slice(0, -1))).toMatchObject({ broken_at: rows.length });
  });
});
