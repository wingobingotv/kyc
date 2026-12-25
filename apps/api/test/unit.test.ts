import { generateKeyPairSync, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { brevoMailer } from "../src/adapters/mailer.js";
import { isPublicAddress } from "../src/adapters/webhookSender.js";
import { base32, hashPassword, open, seal, TenantCipher, totp, uuid, verifyPassword, verifyTotp } from "../src/core/crypto.js";
import { INBOUND, OUTBOUND, readSignatureHeaders, signRequest, verifySignature } from "../src/core/signing.js";
import { ageOn, asciiDigits, checkDocument, iranianNationalNumberValid, normalizeName, toIsoDate } from "../src/domain/document.js";
import { afterFailedTry, canTransition, currentUserStep, EVENT_FOR_STATUS, possibleSteps, readyToApprove, readyToSubmit, stepsToReopen, type ActorType, type CaseStatus } from "../src/domain/workflow.js";
import { renderMail, type MailKind } from "../src/email/render.js";

const STATUSES = Object.keys(EVENT_FOR_STATUS) as CaseStatus[];
const ACTORS: ActorType[] = ["platform", "user", "admin", "engine"];

describe("workflow", () => {
  it("lets only a person approve, reject or ask again, and only from review", () => {
    for (const to of ["APPROVED", "REJECTED", "RESUBMISSION_REQUIRED"] as const) {
      const allowed = STATUSES.flatMap((from) => ACTORS.filter((a) => canTransition(from, to, a)).map((a) => `${from}:${a}`));
      expect(allowed).toEqual(["UNDER_REVIEW:admin"]);
    }
  });
  it("never leaves a final status", () => {
    for (const from of ["APPROVED", "REJECTED", "CANCELLED"] as const) for (const to of STATUSES) for (const a of ACTORS) expect(canTransition(from, to, a)).toBe(false);
  });
  it("gives the user no transition of their own", () => {
    for (const from of STATUSES) for (const to of STATUSES) expect(canTransition(from, to, "user")).toBe(false);
  });
  it("does not submit or approve an empty or unfinished case", () => {
    expect(readyToSubmit([])).toBe(false);
    expect(readyToApprove([])).toBe(false);
    expect(readyToSubmit([{ type: "WELCOME", status: "PASSED", position: 0 }, { type: "DOCUMENT_FRONT", status: "RETRY", position: 1 }])).toBe(false);
    expect(readyToApprove([{ type: "FACE_MATCHING", status: "PENDING", position: 0 }])).toBe(false);
  });
  it("offers the first unfinished user step by position, and no background step", () => {
    expect(currentUserStep([{ type: "FACE_MATCHING", status: "PENDING", position: 0 }, { type: "DOCUMENT_BACK", status: "PENDING", position: 2 }, { type: "DOCUMENT_FRONT", status: "RETRY", position: 1 }])?.type).toBe("DOCUMENT_FRONT");
  });
  it("lets a later step come first only when everything it builds on is done", () => {
    const TYPES = ["WELCOME", "DEVICE_CHECK", "DOCUMENT_SELECTION", "DOCUMENT_FRONT", "DOCUMENT_BACK", "DOCUMENT_ANALYSIS", "ACTIVE_LIVENESS", "PASSIVE_LIVENESS", "FACE_MATCHING", "VIDEO_DECLARATION"];
    const at = (done: string[], skipped: string[] = []): { id: string; type: string; status: "PASSED" | "PENDING" | "NOT_APPLICABLE"; position: number }[] =>
      TYPES.map((type, position) => ({ id: type.toLowerCase(), type, position, status: done.includes(type) ? "PASSED" : skipped.includes(type) ? "NOT_APPLICABLE" : "PENDING" }));
    const possible = (done: string[], skipped: string[] = []): string[] => possibleSteps(at(done, skipped)).map((s) => s.type);
    // Nothing before the privacy notice, and no photo before the camera was tried and a document was chosen.
    expect(possible([])).toEqual(["WELCOME"]);
    expect(possible(["WELCOME"])).toEqual(["DEVICE_CHECK", "DOCUMENT_SELECTION"]);
    expect(possible(["WELCOME", "DOCUMENT_SELECTION"])).toEqual(["DEVICE_CHECK"]);
    expect(possible(["WELCOME", "DEVICE_CHECK"])).toEqual(["DOCUMENT_SELECTION", "ACTIVE_LIVENESS", "PASSIVE_LIVENESS"]);
    const start = ["WELCOME", "DEVICE_CHECK", "DOCUMENT_SELECTION"];
    expect(possible(start)).toEqual(["DOCUMENT_FRONT", "DOCUMENT_BACK", "ACTIVE_LIVENESS", "PASSIVE_LIVENESS"]);
    // The details are read from both photos. A passport has no back, and that holds nothing up.
    expect(possible([...start, "DOCUMENT_FRONT"])).not.toContain("DOCUMENT_ANALYSIS");
    expect(possible([...start, "DOCUMENT_FRONT"], ["DOCUMENT_BACK"])).toEqual(["DOCUMENT_ANALYSIS", "ACTIVE_LIVENESS", "PASSIVE_LIVENESS"]);
    // The declaration has the confirmed name in it and is compared with the face: both first. No background step, ever.
    expect(possible([...start, "DOCUMENT_FRONT", "DOCUMENT_BACK", "DOCUMENT_ANALYSIS"])).toEqual(["ACTIVE_LIVENESS", "PASSIVE_LIVENESS"]);
    expect(possible([...start, "DOCUMENT_FRONT", "DOCUMENT_BACK", "DOCUMENT_ANALYSIS", "PASSIVE_LIVENESS"])).toEqual(["ACTIVE_LIVENESS", "VIDEO_DECLARATION"]);
    // The step that was chosen counts only while it is possible. Otherwise the order does.
    expect(currentUserStep(at(start), "passive_liveness")?.type).toBe("PASSIVE_LIVENESS");
    expect(currentUserStep(at(start), "video_declaration")?.type).toBe("DOCUMENT_FRONT");
    expect(currentUserStep(at(start), "face_matching")?.type).toBe("DOCUMENT_FRONT");
    expect(currentUserStep(at([...start, "PASSIVE_LIVENESS"]), "passive_liveness")?.type).toBe("DOCUMENT_FRONT");
    expect(currentUserStep(at(start), null)?.type).toBe("DOCUMENT_FRONT");
  });
  it("hands over to a person when tries run out", () => {
    expect([afterFailedTry(4, 5), afterFailedTry(5, 5)]).toEqual(["RETRY", "NEEDS_REVIEW"]);
  });
  it("reopens everything a repeated step makes out of date", () => {
    expect(stepsToReopen(["DOCUMENT_FRONT"])).toEqual(["DOCUMENT_FRONT", "DOCUMENT_ANALYSIS", "FACE_MATCHING", "EVIDENCE_VALIDATION"]);
  });
});

describe("documents", () => {
  it("converts Persian dates, including a leap day", () => {
    expect(toIsoDate("۱۳۷۰/۰۱/۱۵", "persian")).toBe("1991-04-04");
    expect(toIsoDate("1403-12-30", "persian")).toBe("2025-03-20");
    expect(toIsoDate("1404-12-30", "persian")).toBeNull();
    expect(toIsoDate("2025-02-29", "gregorian")).toBeNull();
    expect(toIsoDate("٢٠٢٤/٠٢/٢٩", "gregorian")).toBe("2024-02-29");
    expect(toIsoDate("15/01/1370", "persian")).toBeNull();
  });
  it("checks the national number's check digit", () => {
    expect(iranianNationalNumberValid("0123456789")).toBe(true);
    for (const bad of ["0123456788", "1111111111", "123456789", "01234567890", "012345678a"]) expect(iranianNationalNumberValid(bad)).toBe(false);
  });
  it("gives one spelling to one name and reads both digit sets", () => {
    expect(normalizeName(" علي   كريمي ")).toBe("علی کریمی");
    expect(asciiDigits("۰۱۲٣٤٥")).toBe("012345");
  });
  it("counts age by birthday", () => {
    expect(ageOn("2009-01-11", new Date("2027-01-10T00:00:00Z"))).toBe(17);
    expect(ageOn("2009-01-10", new Date("2027-01-10T00:00:00Z"))).toBe(18);
  });
  it("flags for the reviewer and never fills in a missing value", () => {
    const base = { full_name: "Test Person", calendar: "gregorian" as const };
    const now = new Date("2027-01-10T00:00:00Z");
    const minor = checkDocument({ ...base, date_of_birth: "2010-05-05", document_number: "0123456788", expiry_date: "2020-01-01" }, { country: "IR", type: "NATIONAL_ID" }, 18, now);
    expect(minor.map((f) => f.check)).toEqual([null, "UNDER_MINIMUM_AGE", "CHECK_DIGIT_INVALID", "DOCUMENT_EXPIRED"]);
    const passport = checkDocument({ ...base, date_of_birth: "1990-05-05", document_number: "a 12-34" }, { country: "FR", type: "PASSPORT" }, 18, now);
    expect(passport.map((f) => [f.name, f.normalized, f.check])).toEqual([["full_name", "Test Person", null], ["date_of_birth", "1990-05-05", null], ["document_number", "A1234", null]]);
    expect(checkDocument({ ...base, date_of_birth: "2030-01-01", document_number: "1" }, { country: "FR", type: "PASSPORT" }, 18, now)[1]!.check).toBe("DATE_INVALID");
  });
});

describe("encryption", () => {
  const key = randomBytes(32);
  it("opens only with the same key, place and bytes", () => {
    const sealed = seal(key, Buffer.from("secret"), "a");
    expect(open(key, sealed, "a").toString()).toBe("secret");
    expect(() => open(key, sealed, "b")).toThrow();
    expect(() => open(randomBytes(32), sealed, "a")).toThrow();
    sealed[sealed.length - 1]! ^= 1;
    expect(() => open(key, sealed, "a")).toThrow();
  });
  it("ties a tenant key to its tenant", () => {
    const wrapped = TenantCipher.wrapNew(key, "t1");
    expect(() => TenantCipher.unwrap(key, "t2", wrapped)).toThrow();
    const cipher = TenantCipher.unwrap(key, "t1", wrapped);
    expect(cipher.readText(cipher.text("سلام", "x"), "x")).toBe("سلام");
  });
  it("hashes passwords and sorts ids by time", async () => {
    const stored = await hashPassword("one");
    expect(await verifyPassword("one", stored)).toBe(true);
    expect(await verifyPassword("two", stored)).toBe(false);
    expect(uuid(1000) < uuid(2000)).toBe(true);
  });
  it("matches the RFC 6238 and RFC 4648 test values, and takes a code once", () => {
    const secret = Buffer.from("12345678901234567890");
    expect(totp(secret, 1)).toBe("287082");
    expect(totp(secret, Math.floor(1111111109 / 30))).toBe("081804");
    expect(base32(Buffer.from("foobar"))).toBe("MZXW6YTBOI");
    expect(verifyTotp(secret, "287082", 0, new Date(59_000))).toBe(1);
    expect(verifyTotp(secret, "287082", 1, new Date(59_000))).toBeNull();
    expect(verifyTotp(secret, "287082", 0, new Date(200_000))).toBeNull();
  });
});

describe("signing", () => {
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  const pem = publicKey.export({ type: "spki", format: "pem" }) as string;
  const now = new Date("2027-01-10T09:00:00Z");
  const request = { context: INBOUND, method: "POST", path: "/v1/x?a=1", body: Buffer.from("{}") };
  const headers = readSignatureHeaders(signRequest(privateKey, "k", request, now), now)!;
  it("covers the direction, method, path, query and body", () => {
    expect(verifySignature(pem, headers, request)).toBe(true);
    for (const change of [{ context: OUTBOUND }, { method: "GET" }, { path: "/v1/x?a=2" }, { body: Buffer.from("{ }") }]) expect(verifySignature(pem, headers, { ...request, ...change })).toBe(false);
    expect(verifySignature(pem, { ...headers, nonce: "another-nonce-123" }, request)).toBe(false);
    expect(verifySignature(generateKeyPairSync("rsa", { modulusLength: 2048 }).publicKey.export({ type: "spki", format: "pem" }) as string, headers, request)).toBe(false);
  });
  it("refuses old, future and malformed headers", () => {
    const signed = signRequest(privateKey, "k", request, now);
    expect(readSignatureHeaders(signed, new Date(now.getTime() + 301_000))).toBeNull();
    expect(readSignatureHeaders(signed, new Date(now.getTime() - 301_000))).toBeNull();
    expect(readSignatureHeaders({ ...signed, "x-wb-signature": "v1=abc" }, now)).toBeNull();
    expect(readSignatureHeaders({}, now)).toBeNull();
  });
});

it("sends webhooks to public addresses only", () => {
  for (const a of ["127.0.0.1", "10.1.2.3", "172.31.0.1", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "::1", "::ffff:127.0.0.1", "fe80::1", "fd00::1", "2002:7f00:1::", "2001:db8::1", "64:ff9b::7f00:1", "localhost"]) expect(isPublicAddress(a), a).toBe(false);
  for (const a of ["1.1.1.1", "172.32.0.1", "2606:4700:4700::1111"]) expect(isPublicAddress(a), a).toBe(true);
});

describe("mail", () => {
  const kinds: MailKind[] = ["INVITATION", "REMINDER", "RESUBMISSION", "APPROVED", "REJECTED"];
  it("has every message in every language, with nothing left unfilled", () => {
    for (const language of ["en", "fa-IR", "ar", "fr"]) for (const kind of kinds) {
      const mail = renderMail(kind, language, "a@b.test", { platform: "<b>P</b>", link: "https://kyc.test/verify/x", dueAt: new Date("2027-02-01T00:00:00Z") });
      const all = JSON.stringify(mail);
      expect(all).not.toMatch(/\{\{|undefined|null/);
      expect(mail.html).not.toContain("<b>P</b>");
      expect(mail.html).toContain(["fa-IR", "ar"].includes(language) ? 'dir="rtl"' : 'dir="ltr"');
    }
  });
  it("goes to Brevo with the text and the sender, and an error holds no address", async () => {
    const mail = { to: "a@b.test", subject: "S", text: "T", html: "<p>H</p>" };
    const config = { key: "secret", from: { name: "KYC", email: "noreply@wingobingo.tv" }, replyTo: null };
    let sent: { url: string; init: RequestInit } | null = null;
    const answer = (status: number, body: unknown): typeof fetch => async (url, init) => { sent = { url: String(url), init: init! }; return new Response(JSON.stringify(body), { status }); };
    await brevoMailer(config, answer(201, { messageId: "<1@x>" })).send(mail);
    expect(sent!.url).toBe("https://api.brevo.com/v3/smtp/email");
    expect(sent!.init.headers).toMatchObject({ "api-key": "secret" });
    expect(JSON.parse(String(sent!.init.body))).toEqual({ sender: config.from, to: [{ email: "a@b.test" }], subject: "S", htmlContent: "<p>H</p>", textContent: "T" });
    await brevoMailer({ ...config, replyTo: "help@b.test" }, answer(201, { messageId: "<1@x>" })).send(mail);
    expect(JSON.parse(String(sent!.init.body)).replyTo).toEqual({ email: "help@b.test" });

    const fails = (send: typeof fetch): Promise<unknown> => brevoMailer(config, send).send(mail).then(() => null, (err: Error & { code: string }) => [err.code, err.message]);
    expect(await fails(answer(400, { message: "a@b.test is not valid" }))).toEqual(["BREVO_400", "BREVO_400"]);
    expect(await fails(answer(201, {}))).toEqual(["BREVO_NO_MESSAGE_ID", "BREVO_NO_MESSAGE_ID"]);
    expect(await fails(async () => { throw new TypeError("fetch failed"); })).toEqual(["BREVO_NOT_REACHED", "BREVO_NOT_REACHED"]);
    expect(brevoMailer(null).configured).toBe(false);
  });
  it("keeps the same keys in every language file", () => {
    const keys = (l: string): string => JSON.stringify(Object.entries(JSON.parse(readFileSync(new URL(`../src/email/copy/${l}.json`, import.meta.url), "utf8")) as object).map(([k, v]) => [k, typeof v === "object" ? Object.keys(v as object) : "text"]).sort());
    for (const l of ["fa", "ar", "fr"]) expect(keys(l)).toBe(keys("en"));
  });
});
