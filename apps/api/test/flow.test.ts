import type { Platform } from "@kyc/platform-simulator";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { sha256Hex } from "../src/core/crypto.js";
import type { Tenant } from "../src/gen/client.js";
import { DETAILS, Person, photo, World } from "./harness.js";

let w: World;
let tenant: Tenant;
let platform: Platform;
let reviewer: Person;

beforeAll(async () => {
  w = await World.start();
  ({ tenant, platform } = await w.tenant("alpha"));
  w.webhook = (headers, path, body) => platform.receiveWebhook(headers, path, body);
  reviewer = await w.admin(tenant, "REVIEWER");
});
afterAll(() => w.stop());
beforeEach(() => w.advance(61_000));

const url = (user: string, suffix = ""): string => `/v1/verification-cases/${platform.cases.get(user)!.caseId}${suffix}`;
const version = async (user: string): Promise<number> => (await reviewer.get(url(user))).body.case_version;
async function submitted(user: string, options: Parameters<Person["complete"]>[0] = {}): Promise<Person> {
  await platform.requireVerification(user);
  const person = await w.open((await platform.afterLogin(user))!);
  await person.complete(options);
  await w.work();
  return person;
}

describe("the whole journey", () => {
  it("goes from the platform's request to a person's decision and back", async () => {
    await platform.requireVerification("u-1", "player@example.test");
    expect(platform.mayWithdraw("u-1")).toBe(false);
    await w.work();
    await w.work();
    expect(platform.cases.get("u-1")!.status).toBe("INVITED");
    expect(w.mails.at(-1)!.to).toBe("player@example.test");

    // The link in the message leads to the platform's own sign-in and opens nothing by itself.
    const link = /https:\/\/kyc\.test\/verify\/([\w-]{43})/.exec(w.mails.at(-1)!.text)![1]!;
    const invitation = await w.http("GET", `/v1/invitations/${link}`);
    expect(invitation.body).toEqual({ platform: "Platform alpha", login_url: "https://alpha.test/login", support_url: "https://alpha.test/support", language: "fa-IR" });
    expect(invitation.headers["set-cookie"]).toBeUndefined();

    const target = (await platform.afterLogin("u-1"))!;
    expect(new URL(target).search).toBe("");
    const person = await w.open(target);
    expect((await person.get("/v1/me/verification")).body).toMatchObject({ status: "IN_PROGRESS", account: "pl•••@example.test", current_step: { type: "WELCOME" } });
    await person.complete();
    expect((await person.get("/v1/me/verification")).body).toMatchObject({ status: "SUBMITTED", current_step: null });
    await w.work();

    const review = (await reviewer.get(`/v1/admin/cases/${platform.cases.get("u-1")!.caseId}`)).body;
    expect(review.status).toBe("UNDER_REVIEW");
    // Nothing checked the face, and the record says so.
    expect(review.results.map((r: { step: string; verdict: string; score: null }) => [r.step, r.verdict, r.score])).toEqual(["ACTIVE_LIVENESS", "ACTIVE_LIVENESS", "ACTIVE_LIVENESS", "PASSIVE_LIVENESS", "VIDEO_DECLARATION", "FACE_MATCHING", "FACE_MATCHING"].map((step) => [step, "NOT_CONFIGURED", null]));
    expect(review.document.fields.map((f: { name: string; normalized: string; check: null }) => [f.name, f.normalized, f.check])).toEqual([
      ["full_name", "سارا نمونه", null], ["date_of_birth", "1991-04-04", null], ["document_number", "0123456789", null], ["expiry_date", "2031-03-21", null],
    ]);

    const decided = await reviewer.post(url("u-1", "/approve"), { expected_version: review.case_version, reason_code: "DOCUMENTS_CONFIRMED" });
    expect(decided).toMatchObject({ status: 200, body: { status: "APPROVED" } });
    await w.work();
    expect(platform.mayWithdraw("u-1")).toBe(true);
    expect(platform.events.filter((e) => e.data.external_user_id === "u-1").map((e) => e.type).sort()).toEqual([
      "verification.approved", "verification.invited", "verification.processing", "verification.required", "verification.started", "verification.submitted", "verification.under_review",
    ]);
    expect(await platform.afterLogin("u-1")).toBeNull();
    // Events say what happened, not who the person is.
    expect(JSON.stringify(platform.events)).not.toMatch(/نمونه|0123456789|example\.test/);
    expect((await platform.call("GET", "/v1/external-users/u-1/verification-status")).body).toMatchObject({ verified: true, required: false, restriction_level: "NONE", active_case: null });
  });

  it("stores personal data and pictures encrypted only", async () => {
    const dump = await w.pg.query<{ row: string }>("select row_to_json(f)::text as row from document_fields f union all select row_to_json(u)::text from external_users u");
    await w.pg.exec("reset role");
    const all = await w.pg.query<{ row: string }>("select row_to_json(f)::text as row from document_fields f union all select row_to_json(u)::text from external_users u");
    await w.pg.exec("set role kyc_app");
    expect(dump.rows).toHaveLength(0);
    expect(all.rows.length).toBeGreaterThan(4);
    expect(all.rows.map((r) => r.row).join()).not.toMatch(/نمونه|0123456789|player@/);
    for (const [key, data] of w.storage.objects) {
      expect(key).toMatch(new RegExp(`^tenant/${tenant.id}/cases/[\\w-]+/(documents|facial-evidence|liveness|declarations)/[\\w-]+$`));
      expect(data[0]).toBe(1);
      expect(data.subarray(0, 64).includes(Buffer.from([0xff, 0xd8, 0xff]))).toBe(false);
    }
  });

  it("rejects without lifting the restriction", async () => {
    await submitted("u-rejected");
    await reviewer.post(url("u-rejected", "/reject"), { expected_version: await version("u-rejected"), reason_code: "DOCUMENT_NOT_GENUINE" });
    await w.work();
    expect(platform.cases.get("u-rejected")!.status).toBe("REJECTED");
    expect(platform.mayWithdraw("u-rejected")).toBe(false);
  });
});

describe("steps", () => {
  it("cannot be skipped, repeated or sent to another kind of step", async () => {
    await platform.requireVerification("u-skip");
    const person = await w.open((await platform.afterLogin("u-skip"))!);
    const { steps, current_step } = (await person.get("/v1/me/verification")).body;
    const at = (type: string): string => `/v1/me/steps/${steps.find((s: { type: string }) => s.type === type).id}`;
    expect((await person.upload(`${at("DOCUMENT_FRONT")}/image`, await photo())).body.error.code).toBe("STEP_NOT_ACTIVE");
    expect((await person.post(`/v1/me/steps/${current_step.id}/device-check`, { camera: true })).body.error.code).toBe("STEP_NOT_ACTIVE");
    const consent = { privacy: true, biometric: true, language: "en" };
    expect((await person.post(`${at("WELCOME")}/consents`, { ...consent, privacy: false })).body.error.code).toBe("CONSENT_REQUIRED");
    expect((await person.post(`${at("WELCOME")}/consents`, consent)).status).toBe(204);
    expect((await person.post(`${at("WELCOME")}/consents`, consent)).body.error.code).toBe("STEP_NOT_ACTIVE");
    expect((await person.post(`${at("DEVICE_CHECK")}/device-check`, { camera: false })).body.error.code).toBe("CAMERA_REQUIRED");
  });

  it("explains a bad picture, does not keep it, and lets a person look after five tries", async () => {
    await platform.requireVerification("u-photo");
    const person = await w.open((await platform.afterLogin("u-photo"))!);
    await person.complete({ until: "DOCUMENT_FRONT" });
    const before = w.storage.objects.size;
    const send = async (data: Buffer): ReturnType<Person["upload"]> => person.upload(`/v1/me/steps/${(await person.step()).id}/image`, data);
    expect((await send(await photo(1200, 800, { blur: true }))).body).toEqual({ accepted: false, problem: "BLURRED" });
    expect((await send(await photo(1200, 800, { dark: true }))).body.problem).toBe("TOO_DARK");
    expect((await send(await photo(400, 300))).body.problem).toBe("TOO_SMALL");
    expect((await send(Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'/>"))).body.error.code).toBe("FILE_INVALID");
    expect((await send(Buffer.alloc(0))).body.error.code).toBe("FILE_INVALID");
    expect((await send(await photo(400, 300))).body.problem).toBe("TOO_SMALL");
    expect(w.storage.objects.size).toBe(before);
    expect((await send(await photo(400, 300))).body).toEqual({ accepted: true, problem: null });
    expect((await person.step()).type).toBe("DOCUMENT_BACK");
    expect((await reviewer.get(url("u-photo"))).body.steps.find((s: { type: string }) => s.type === "DOCUMENT_FRONT").status).toBe("NEEDS_REVIEW");
  });

  it("asks for a back only when the document has one", async () => {
    const person = await submitted("u-passport", { type: "PASSPORT" });
    expect((await person.get("/v1/me/verification")).body.steps.map((s: { type: string }) => s.type)).not.toContain("DOCUMENT_BACK");
    expect((await reviewer.get(url("u-passport"))).body.status).toBe("UNDER_REVIEW");
  });

  it("gives one chance to correct a mistyped number, then leaves it to the reviewer", async () => {
    await platform.requireVerification("u-typo");
    const person = await w.open((await platform.afterLogin("u-typo"))!);
    await person.complete({ until: "DOCUMENT_ANALYSIS" });
    const at = `/v1/me/steps/${(await person.step()).id}/details`;
    expect((await person.post(at, { ...DETAILS, date_of_birth: "1370/13/01" })).body.error).toMatchObject({ code: "DATE_INVALID", details: [{ field: "date_of_birth" }] });
    expect((await person.post(at, { ...DETAILS, document_number: "0123456788" })).status).toBe(204);
    expect(await person.step()).toMatchObject({ type: "DOCUMENT_ANALYSIS", problem: "CHECK_DIGIT_INVALID" });
    expect((await person.post(at, { ...DETAILS, document_number: "0123456788" })).status).toBe(204);
    const fields = (await reviewer.get(`/v1/admin/cases/${platform.cases.get("u-typo")!.caseId}`)).body.document.fields;
    expect(fields.find((f: { name: string }) => f.name === "document_number").check).toBe("CHECK_DIGIT_INVALID");
  });

  it("offers a real way round the face check, and does not bring it back later", async () => {
    await submitted("u-noface", { biometric: false });
    const view = (await reviewer.get(`/v1/admin/cases/${platform.cases.get("u-noface")!.caseId}`)).body;
    expect(view.status).toBe("UNDER_REVIEW");
    expect(view.steps.filter((s: { code: string }) => s.code === "BIOMETRIC_DECLINED").map((s: { type: string }) => s.type)).toEqual(["ACTIVE_LIVENESS", "PASSIVE_LIVENESS", "FACE_MATCHING"]);
    expect(view.evidence.map((e: { kind: string }) => e.kind)).not.toContain("SELFIE");
    expect(view.results.map((r: { step: string }) => r.step)).toEqual(["VIDEO_DECLARATION"]);
    const again = await reviewer.post(url("u-noface", "/resubmission"), { expected_version: view.case_version, steps: [{ type: "PASSIVE_LIVENESS", reason_code: "UNCLEAR" }] });
    expect(again.status).toBe(400);
    expect((await reviewer.post(url("u-noface", "/resubmission"), { expected_version: view.case_version, steps: [{ type: "DOCUMENT_FRONT", reason_code: "UNCLEAR" }] })).status).toBe(200);
    const after = (await reviewer.get(`/v1/admin/cases/${platform.cases.get("u-noface")!.caseId}`)).body;
    expect(after.steps.find((s: { type: string }) => s.type === "FACE_MATCHING").code).toBe("BIOMETRIC_DECLINED");
  });
});

describe("asking again", () => {
  it("repeats only what was asked for and keeps the old file as history", async () => {
    await submitted("u-again");
    const res = await reviewer.post(url("u-again", "/resubmission"), { expected_version: await version("u-again"), steps: [{ type: "DOCUMENT_BACK", reason_code: "UNREADABLE" }] });
    expect(res.body.status).toBe("RESUBMISSION_REQUIRED");
    const person = await w.open((await platform.afterLogin("u-again"))!);
    expect(await person.step()).toMatchObject({ type: "DOCUMENT_BACK", problem: "UNREADABLE" });
    await person.upload(`/v1/me/steps/${(await person.step()).id}/image`, await photo());
    expect((await person.step()).type).toBe("DOCUMENT_ANALYSIS");
    await person.complete();
    await w.work();
    const evidence = (await reviewer.get(url("u-again", "/evidence"))).body.filter((e: { kind: string }) => e.kind === "DOCUMENT_BACK");
    expect(evidence.map((e: { version: number; superseded: boolean }) => [e.version, e.superseded])).toEqual([[1, true], [2, false]]);
    expect((await reviewer.get(url("u-again"))).body.status).toBe("UNDER_REVIEW");
  });
});

describe("decisions", () => {
  it("need the current version, a case under review and finished steps", async () => {
    await platform.requireVerification("u-early");
    const early = await reviewer.post(url("u-early", "/approve"), { expected_version: 1, reason_code: "OK_CONFIRMED" });
    expect(early.body.error.code).toBe("CASE_NOT_REVIEWABLE");
    await submitted("u-version");
    const current = await version("u-version");
    expect((await reviewer.post(url("u-version", "/approve"), { expected_version: current - 1, reason_code: "OK_CONFIRMED" })).body.error.code).toBe("VERSION_CONFLICT");
    // Two reviewers at once: one decision.
    const both = await Promise.all(["/approve", "/reject"].map((x) => reviewer.post(url("u-version", x), { expected_version: current, reason_code: "OK_CONFIRMED" })));
    expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
  });
});

describe("evidence", () => {
  it("opens once, within a minute, for the reviewer who gave a reason", async () => {
    await submitted("u-evidence");
    const [first] = (await reviewer.get(url("u-evidence", "/evidence"))).body;
    const ask = `/v1/evidence/${first.id}/access-token`;
    expect((await reviewer.post(ask, { reason: "" })).status).toBe(400);
    const path = async (): Promise<string> => new URL((await reviewer.post(ask, { reason: "Checking the document" })).body.url).pathname;

    const link = await path();
    const other = await w.admin(tenant, "SENIOR_REVIEWER");
    expect((await other.get(link)).status).toBe(404);
    const opened = await reviewer.get(link);
    expect(opened.headers["content-type"]).toBe("image/jpeg");
    expect(opened.headers["cache-control"]).toBe("no-store");
    expect(opened.raw.subarray(0, 3)).toEqual(Buffer.from([0xff, 0xd8, 0xff]));
    expect((await reviewer.get(link)).status).toBe(404);

    const late = await path();
    w.advance(60_001);
    expect((await reviewer.get(late)).status).toBe(404);

    const audit = (await other.get(url("u-evidence", "/audit-events"))).body.items;
    expect(audit.filter((e: { action: string }) => e.action === "evidence.open")).toHaveLength(2);
  });

  it("refuses a file that was changed in storage", async () => {
    await submitted("u-tamper");
    const [first] = (await reviewer.get(url("u-tamper", "/evidence"))).body;
    const row = await w.read((tx) => tx.evidence.findFirstOrThrow({ where: { sha256: first.sha256 } }));
    const data = Buffer.from(w.storage.objects.get(row.objectKey)!);
    data[data.length - 1]! ^= 1;
    w.storage.objects.set(row.objectKey, data);
    const link = new URL((await reviewer.post(`/v1/evidence/${first.id}/access-token`, { reason: "Checking the document" })).body.url).pathname;
    const res = await reviewer.get(link);
    expect(res).toMatchObject({ status: 500, body: { error: { code: "INTERNAL_ERROR", message: "Something went wrong on our side." } } });
  });
});

it("keeps an audit chain in which every entry follows from the one before", async () => {
  const rows = await w.read((tx) => tx.auditEvent.findMany({ where: { tenantId: tenant.id }, orderBy: { seq: "asc" } }));
  const { auditHash } = await import("../src/services/records.js");
  let previous = rows[0]!.prevHash;
  rows.forEach((row, i) => {
    expect(row.seq).toBe(i + 1);
    expect(row.prevHash).toBe(previous);
    expect(auditHash(row)).toBe(row.hash);
    previous = row.hash;
  });
  expect((await w.read((tx) => tx.auditHead.findUniqueOrThrow({ where: { tenantId: tenant.id } }))).hash).toBe(previous);
  expect(sha256Hex("x")).toHaveLength(64);
  await expect(w.read((tx) => tx.auditEvent.updateMany({ where: { tenantId: tenant.id }, data: { action: "x" } }))).rejects.toThrow();
  await expect(w.read((tx) => tx.auditEvent.deleteMany({ where: { tenantId: tenant.id } }))).rejects.toThrow();
});
