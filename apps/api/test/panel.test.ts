import { createHash, generateKeyPairSync, randomBytes, sign, type KeyObject } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Platform } from "@kyc/platform-simulator";
import type { Tenant } from "../src/gen/client.js";
import { addTenantKey } from "../src/services/tenants.js";
import { World, type Http, type Person } from "./harness.js";

/**
 * Administrators of a platform's own panel (DEV-434). The platform signs each of their requests and names the person.
 * The signature is written out here a second time, as a platform would: sharing the service's code would hide a mistake in it.
 */
let w: World;
let tenant: Tenant;
let platform: Platform;
let manager: Person;
let backOffice: KeyObject;
let otherOffice: KeyObject;
beforeAll(async () => {
  w = await World.start();
  ({ tenant, platform } = await w.tenant("shop"));
  w.webhook = (headers, path, body) => platform.receiveWebhook(headers, path, body);
  manager = await w.admin(tenant, "TENANT_ADMIN");
  const add = async (slug: string, keyId: string, review: boolean): Promise<KeyObject> => {
    const { privateKey, publicKey } = generateKeyPairSync("ed25519");
    await addTenantKey(w.app, slug, keyId, publicKey.export({ type: "spki", format: "pem" }) as string, review);
    return privateKey;
  };
  backOffice = await add("shop", "shop-back-office", true);
  await w.tenant("rival");
  otherOffice = await add("rival", "rival-back-office", true);
});
afterAll(() => w.stop());

interface As { id: string; name: string; key?: KeyObject; keyId?: string; claim?: string; signedClaim?: string; nonce?: string }
const claimOf = (who: { id: string; name: string }): string => Buffer.from(JSON.stringify({ id: who.id, name: who.name })).toString("base64url");
const sha = (data: string | Buffer): string => createHash("sha256").update(data).digest("hex");
async function call(who: As, method: "GET" | "POST", path: string, body?: object): Promise<Http> {
  const raw = Buffer.from(body ? JSON.stringify(body) : "");
  const claim = who.claim ?? claimOf(who);
  const timestamp = String(Math.floor(w.time.getTime() / 1000));
  const nonce = who.nonce ?? randomBytes(16).toString("hex");
  const lines = ["WB-KYC-V1 platform-admin->kyc", method, path, timestamp, nonce, sha(raw), sha(who.signedClaim ?? claim)];
  return w.http(method, path, {
    ...(raw.length ? { raw } : {}),
    headers: {
      "x-wb-key-id": who.keyId ?? "shop-back-office", "x-wb-timestamp": timestamp, "x-wb-nonce": nonce, "x-wb-admin": claim,
      "x-wb-signature": `v1=${sign(null, Buffer.from(lines.join("\n")), who.key ?? backOffice).toString("base64")}`,
    },
  });
}
const mina: As = { id: "41", name: "mina" };

/** A case that waits for its decision. */
const submitted = async (user: string, on = platform): Promise<{ id: string; version: number }> => {
  const { caseId } = await on.requireVerification(user);
  await (await w.open((await on.afterLogin(user))!)).complete();
  await w.work();
  const state = (await on.call<{ status: string; case_version: number }>("GET", `/v1/verification-cases/${caseId}/status`)).body;
  expect(state.status).toBe("UNDER_REVIEW");
  return { id: caseId, version: state.case_version };
};
const staff = async (): Promise<any[]> => (await manager.get("/v1/admin/staff")).body; // eslint-disable-line @typescript-eslint/no-explicit-any

describe("an administrator of the platform's panel", () => {
  it("reviews a case, opens a picture with a reason and decides, all under their own name", async () => {
    const c = await submitted("p-1");
    const me = await call(mina, "GET", "/v1/admin/me");
    expect([me.status, me.body]).toEqual([200, { name: "mina", role: "REVIEWER", platform: tenant.name, may: { read: true, openEvidence: true, decide: true, operate: false, audit: false, settings: false } }]);

    const view = await call(mina, "GET", `/v1/admin/cases/${c.id}`);
    expect([view.status, view.body.status, view.body.evidence.length > 0]).toEqual([200, "UNDER_REVIEW", true]);
    const token = await call(mina, "POST", `/v1/evidence/${view.body.evidence[0].id}/access-token`, { reason: "Checking the document" });
    expect(token.status).toBe(201);
    const content = new URL(token.body.url).pathname;
    const picture = await call(mina, "GET", content);
    expect([picture.status, picture.headers["content-type"], picture.raw.length > 1000]).toEqual([200, "image/jpeg", true]);
    // The picture was opened for this person. Nobody else can use what opens it.
    const again = await call(mina, "POST", `/v1/evidence/${view.body.evidence[0].id}/access-token`, { reason: "Checking the document" });
    expect((await call({ id: "42", name: "omid" }, "GET", new URL(again.body.url).pathname)).status).toBe(404);
    // And it opens once.
    expect((await call(mina, "GET", content)).status).toBe(404);

    expect((await call(mina, "POST", `/v1/admin/cases/${c.id}/notes`, { text: "Name matches the account." })).status).toBe(201);
    const decided = await call(mina, "POST", `/v1/verification-cases/${c.id}/approve`, { expected_version: c.version, reason_code: "ALL_CHECKS_PASSED" });
    expect([decided.status, decided.body.status]).toEqual([200, "APPROVED"]);
    await w.work();
    // The platform hears of it as of any decision, and lifts its restriction by that.
    expect(platform.events.find((e) => e.type === "verification.approved")).toMatchObject({ data: { case_id: c.id, external_user_id: "p-1", status: "APPROVED" } });

    const after = await call(mina, "GET", `/v1/admin/cases/${c.id}`);
    expect([after.body.decision.by, after.body.notes[0].by]).toEqual(["mina", "mina"]);
    const senior = await w.admin(tenant, "SENIOR_REVIEWER");
    const log = (await senior.get(`/v1/verification-cases/${c.id}/audit-events`)).body.items as { action: string; actor_type: string; actor_id: string }[];
    const account = (await staff()).find((a) => a.name === "mina");
    const mine = log.filter((e) => e.actor_type === "admin").map((e) => e.action);
    expect(mine).toEqual(expect.arrayContaining(["case.view", "evidence.open", "case.note", "case.status"]));
    expect(new Set(log.filter((e) => e.actor_type === "admin").map((e) => `adm_${e.actor_id.replace(/-/g, "")}`))).toEqual(new Set([account.id]));
    expect(account).toMatchObject({ panel: true, email: null, role: "REVIEWER", active: true, last_sign_in: null });
  });

  it("is named only by a key that was registered for it, in a request that was signed as it is", async () => {
    const c = await submitted("p-2");
    const path = `/v1/admin/cases/${c.id}`;
    // The key that opens sessions for players.
    const playerKey = (platform as unknown as { options: { privateKey: KeyObject } }).options.privateKey;
    expect((await call({ ...mina, key: playerKey, keyId: "shop-1" }, "GET", path)).status).toBe(401);
    // Another name than the one that was signed.
    expect((await call({ ...mina, claim: claimOf({ id: "1", name: "root" }), signedClaim: claimOf(mina) }, "GET", path)).status).toBe(401);
    // The same request twice.
    expect((await call({ ...mina, nonce: "a-nonce-used-only-once" }, "GET", path)).status).toBe(200);
    expect((await call({ ...mina, nonce: "a-nonce-used-only-once" }, "GET", path)).status).toBe(401);
    // A platform's signature without a person: reviewing stays closed to it.
    expect((await platform.call("GET", path)).status).toBe(401);
    expect((await platform.call("POST", `/v1/verification-cases/${c.id}/approve`, { expected_version: c.version, reason_code: "ALL_CHECKS_PASSED" })).status).toBe(401);
    // A person who is not named properly.
    expect((await call({ ...mina, claim: Buffer.from(JSON.stringify({ id: "4 1", name: "" })).toString("base64url") }, "GET", path)).status).toBe(400);
    expect((await call(mina, "POST", `/v1/verification-cases/${c.id}/reject`, { expected_version: c.version, reason_code: "NOT_ENOUGH_EVIDENCE" })).body.status).toBe("REJECTED");
  });

  it("reaches the review of a case and nothing else", async () => {
    const c = await submitted("p-3");
    for (const [method, path] of [["GET", "/v1/admin/staff"], ["GET", "/v1/admin/cases"], ["GET", "/v1/admin/audit"], ["GET", "/v1/admin/settings/calls"], ["GET", "/v1/rules"], ["GET", `/v1/verification-cases/${c.id}/audit-events`]] as const) {
      expect([path, (await call(mina, method, path)).status]).toEqual([path, 401]);
    }
    // What the platform may do with its own signature does not become a person's by naming one.
    expect((await call(mina, "POST", `/v1/verification-cases/${c.id}/cancel`, { expected_version: c.version, reason_code: "REQUIREMENT_WITHDRAWN" })).status).toBe(401);
    expect((await call(mina, "POST", "/v1/verification-sessions", { case_id: c.id, external_user_id: "p-3", return_url: "https://shop.test/back" })).status).toBe(401);
  });

  it("has no way to sign in here, and is managed on the staff page like everyone else", async () => {
    const c = await submitted("p-4");
    const account = (await staff()).find((a) => a.name === "mina");
    expect((await manager.post(`/v1/admin/staff/${account.id}/access`)).body.error.code).toBe("PANEL_ACCOUNT");
    expect((await manager.post(`/v1/admin/staff/${account.id}`, { role: "TENANT_ADMIN", active: true })).body.error.code).toBe("PANEL_ACCOUNT");
    expect(await w.read((tx) => tx.admin.findFirstOrThrow({ where: { externalId: "41" }, select: { email: true, passwordHash: true, totpEnc: true } }))).toEqual({ email: null, passwordHash: null, totpEnc: null });

    expect((await manager.post(`/v1/admin/staff/${account.id}`, { role: "REVIEWER", active: false })).status).toBe(204);
    expect((await call(mina, "GET", `/v1/admin/cases/${c.id}`)).status).toBe(403);
    expect((await manager.post(`/v1/admin/staff/${account.id}`, { role: "SENIOR_REVIEWER", active: true })).status).toBe(204);
    expect((await call(mina, "GET", "/v1/admin/me")).body.may).toMatchObject({ decide: true, operate: true, audit: true, settings: false });
    // A new name at the platform is taken over; it is the same account.
    expect((await call({ id: "41", name: "Mina R." }, "GET", "/v1/admin/me")).body.name).toBe("Mina R.");
    expect((await staff()).filter((a) => a.panel).map((a) => a.name).sort()).toEqual(["Mina R.", "omid"]);
  });

  it("belongs to one platform", async () => {
    const c = await submitted("p-5");
    const stranger: As = { id: "41", name: "mina", key: otherOffice, keyId: "rival-back-office" };
    expect((await call(stranger, "GET", `/v1/admin/cases/${c.id}`)).status).toBe(404);
    expect((await call(stranger, "POST", `/v1/verification-cases/${c.id}/approve`, { expected_version: c.version, reason_code: "ALL_CHECKS_PASSED" })).status).toBe(404);
    // The same id there is another person's account.
    expect((await staff()).filter((a) => a.panel).length).toBe(2);
    expect((await call(stranger, "GET", "/v1/admin/me")).body).toMatchObject({ role: "REVIEWER", platform: "Platform rival" });
  });
});
