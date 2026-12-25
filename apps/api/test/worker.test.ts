import type { Platform } from "@kyc/platform-simulator";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { notConfigured, type EngineOutcome } from "../src/adapters/engines.js";
import type { Tenant } from "../src/gen/client.js";
import { cleanUp, deleteExpiredEvidence, deliverWebhooks, expireCases, processCases, queueReminders, sendNotifications, WEBHOOK_DELAYS } from "../src/services/worker.js";
import { World } from "./harness.js";

let w: World;
let tenant: Tenant;
let platform: Platform;
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

beforeEach(async () => {
  w = await World.start();
  ({ tenant, platform } = await w.tenant("alpha"));
  w.webhook = (headers, path, body) => platform.receiveWebhook(headers, path, body);
});
afterEach(() => w.stop());

const create = (user: string, extra: object = {}): ReturnType<Platform["call"]> => platform.call("POST", "/v1/verification-cases", {
  external_user_id: user, reason_code: "CUMULATIVE_THRESHOLD", workflow_id: "standard_identity_verification", language: "en", contact: { email: `${user}@example.test` }, ...extra,
});
const inDays = (n: number): string => new Date(w.time.getTime() + n * DAY).toISOString();
const status = async (caseId: string): Promise<string> => (await platform.call<{ status: string }>("GET", `/v1/verification-cases/${caseId}/status`)).body.status;

describe("webhooks", () => {
  it("are retried with growing gaps, then kept for a person to send again", async () => {
    let calls = 0;
    w.webhook = async () => { calls++; return 503; };
    await create("u", { notification_policy: { send_email: false } });
    await deliverWebhooks(w.app);
    await deliverWebhooks(w.app);
    expect(calls).toBe(1);
    for (const delay of WEBHOOK_DELAYS) {
      w.advance(delay - 1);
      expect(await deliverWebhooks(w.app)).toBe(0);
      w.advance(1);
      expect(await deliverWebhooks(w.app)).toBe(1);
    }
    expect(calls).toBe(WEBHOOK_DELAYS.length + 1);
    w.advance(30 * DAY);
    expect(await deliverWebhooks(w.app)).toBe(0);

    const admin = await w.admin(tenant, "TENANT_ADMIN");
    const [dead] = (await admin.get("/v1/admin/webhook-deliveries")).body;
    expect(dead).toMatchObject({ status: "DEAD", last_status_code: 503, attempts: calls });
    w.webhook = (headers, path, body) => platform.receiveWebhook(headers, path, body);
    expect((await admin.post(`/v1/admin/webhook-deliveries/${dead.id}/redeliver`)).status).toBe(202);
    await deliverWebhooks(w.app);
    expect(platform.events.map((e) => e.id)).toEqual([dead.event_id]);
    // Sent twice, counted once.
    await admin.post(`/v1/admin/webhook-deliveries/${dead.id}/redeliver`);
    await deliverWebhooks(w.app);
    expect(platform.events).toHaveLength(1);
  });

  it("are refused by the platform when changed or replayed", async () => {
    const sent: [Record<string, string>, string, Buffer][] = [];
    w.webhook = async (...args) => { sent.push(args); return platform.receiveWebhook(...args); };
    await create("u");
    await deliverWebhooks(w.app);
    const [headers, path, body] = sent[0]!;
    expect(platform.events).toHaveLength(1);
    expect(await platform.receiveWebhook(headers, path, body)).toBe(401);
    expect(await platform.receiveWebhook({ ...headers, "x-wb-nonce": "a-different-nonce" }, path, Buffer.from(body.toString().replace("REQUIRED", "APPROVED")))).toBe(401);
  });

  it("can all be lost, and the platform still finds the state", async () => {
    w.webhook = async () => { throw new Error("down"); };
    await platform.requireVerification("lost");
    await w.open((await platform.afterLogin("lost"))!);
    expect(platform.cases.get("lost")!.status).toBe("REQUIRED");
    await platform.reconcile(new Date(w.time.getTime() - DAY));
    expect(platform.cases.get("lost")!.status).toBe("IN_PROGRESS");
  });
});

describe("mail", () => {
  it("is sent once, retried when the server fails, and skipped without an address", async () => {
    const { body } = await create("u");
    const { case_id } = body as { case_id: string };
    const send = w.app.mailer.send;
    w.app.mailer.send = async () => { throw Object.assign(new Error("secret@address"), { code: "ECONNREFUSED" }); };
    await sendNotifications(w.app);
    expect(await status(case_id)).toBe("REQUIRED");
    w.app.mailer.send = send;
    w.advance(60_000);
    await sendNotifications(w.app);
    await sendNotifications(w.app);
    expect(w.mails).toHaveLength(1);
    expect(await status(case_id)).toBe("INVITED");

    await create("silent", { contact: undefined });
    await create("partner", { contact: { email: "p1@partner-player.invalid" } });
    await sendNotifications(w.app);
    expect(w.mails).toHaveLength(1);
    const rows = await w.read((tx) => tx.notification.findMany({ orderBy: { id: "asc" } }));
    expect(rows.map((n) => [n.status, n.lastError])).toEqual([["SENT", null], ["SUPPRESSED", "NO_ADDRESS"], ["SUPPRESSED", "NO_ADDRESS"]]);
  });

  it("reminds once per moment, and not somebody who has finished", async () => {
    await create("u", { due_at: inDays(5) });
    await sendNotifications(w.app);
    const remind = async (): Promise<string[]> => { await queueReminders(w.app); await queueReminders(w.app); await sendNotifications(w.app); return w.mails.map((m) => m.subject); };
    expect(await remind()).toHaveLength(1);
    w.advance(2.5 * DAY);
    expect(await remind()).toHaveLength(2);
    w.advance(1.6 * DAY);
    expect(await remind()).toHaveLength(3);

    const person = await w.open((await (async () => { await platform.requireVerification("u"); return platform.afterLogin("u"); })())!);
    await queueReminders(w.app);
    await person.complete();
    expect(await remind()).toHaveLength(3);
  });
});

describe("deadlines", () => {
  it("close the case and its links, keep the requirement, and can be moved", async () => {
    await platform.requireVerification("u");
    const { caseId } = platform.cases.get("u")!;
    const person = await w.open((await platform.afterLogin("u"))!);
    await person.complete({ until: "DOCUMENT_BACK" });
    const get = async (): Promise<{ case_version: number; status: string; steps: { status: string }[] }> => (await platform.call<{ case_version: number; status: string; steps: { status: string }[] }>("GET", `/v1/verification-cases/${caseId}`)).body;
    expect((await platform.call("POST", `/v1/verification-cases/${caseId}/extend`, { expected_version: (await get()).case_version, due_at: inDays(1) })).status).toBe(200);
    w.advance(DAY - 1);
    expect(await expireCases(w.app)).toBe(0);
    w.advance(1);
    expect(await expireCases(w.app)).toBe(1);
    expect((await person.get("/v1/me/verification")).status).toBe(401);
    // Waiting for the deadline must not be a way out.
    expect((await platform.call("GET", "/v1/external-users/u/verification-status")).body).toMatchObject({ required: true, restriction_level: "WITHDRAWAL_BLOCKED", active_case: { status: "EXPIRED" } });

    const done = (await get()).steps.filter((s) => s.status === "PASSED").length;
    expect((await platform.call("POST", `/v1/verification-cases/${caseId}/extend`, { expected_version: (await get()).case_version, due_at: inDays(3) })).body).toMatchObject({ status: "INVITED" });
    expect((await get()).steps.filter((s) => s.status === "PASSED")).toHaveLength(done);
    w.advance(31 * DAY);
    expect(await deleteExpiredEvidence(w.app)).toBe(0);
  });
});

describe("processing", () => {
  it("hands the case to a person when our own check keeps failing", async () => {
    await platform.requireVerification("u");
    const { caseId } = platform.cases.get("u")!;
    await (await w.open((await platform.afterLogin("u"))!)).complete();
    const get = w.storage.get.bind(w.storage);
    w.storage.get = async () => { throw new Error("storage down"); };
    for (let i = 0; i < 5; i++) { await processCases(w.app); w.advance(HOUR); }
    w.storage.get = get;
    expect(await status(caseId)).toBe("UNDER_REVIEW");
    const steps = await w.read((tx) => tx.step.findMany({ where: { type: "FACE_MATCHING" } }));
    expect(steps[0]).toMatchObject({ status: "NEEDS_REVIEW", code: "TECHNICAL_ERROR" });
  });

  it("never lets an engine's answer decide the case", async () => {
    const same = async (): Promise<EngineOutcome> => ({ verdict: "PASS", score: 0.99, engine: "test", engineVersion: "1", modelVersion: null, thresholdVersion: null, codes: [], quality: null, problem: null });
    w.app.engines = { ...notConfigured, faces: { compare: same }, genuineness: { genuine: same }, movements: { movement: same } };
    await platform.requireVerification("u");
    const { caseId } = platform.cases.get("u")!;
    await (await w.open((await platform.afterLogin("u"))!)).complete();
    await processCases(w.app);
    expect(await status(caseId)).toBe("UNDER_REVIEW");
  });
});

describe("retention", () => {
  it("deletes selfies first, documents later, and keeps the record", async () => {
    await platform.requireVerification("u");
    const { caseId } = platform.cases.get("u")!;
    await (await w.open((await platform.afterLogin("u"))!)).complete();
    await processCases(w.app);
    const admin = await w.admin(tenant, "REVIEWER");
    const view = (await admin.get(`/v1/verification-cases/${caseId}`)).body;
    w.advance(400 * DAY);
    expect(await deleteExpiredEvidence(w.app)).toBe(0);
    const again = await w.admin(tenant, "REVIEWER", "second@alpha.test");
    expect((await again.post(`/v1/verification-cases/${caseId}/approve`, { expected_version: view.case_version, reason_code: "DOCUMENTS_CONFIRMED" })).status).toBe(200);
    expect(w.storage.objects.size).toBe(7);
    w.advance(90 * DAY);
    // The face photo, three movements and the declaration, with its words.
    expect(await deleteExpiredEvidence(w.app)).toBe(5);
    expect([...w.storage.objects.keys()].every((k) => k.includes("/documents/"))).toBe(true);
    expect(await w.read((tx) => tx.declaration.findFirst())).toMatchObject({ textEnc: null, nameEnc: null, codeEnc: null, heardEnc: null });
    w.advance(1735 * DAY);
    expect(await deleteExpiredEvidence(w.app)).toBe(2);
    expect(w.storage.objects.size).toBe(0);
    const rows = await w.read((tx) => tx.evidence.findMany());
    expect(rows.every((e) => e.deletedAt && e.sha256.length === 64)).toBe(true);
    await cleanUp(w.app);
    expect(await w.read((tx) => tx.nonce.count())).toBe(0);
  });
});
