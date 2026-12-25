import { ApiError, asPlatform, cipherFor, forTenant, notFound, publicId, type App, type Tx } from "../core/app.js";
import { hashPassword, newToken, open, seal, sha256, uuid, verifyPassword, verifyTotp } from "../core/crypto.js";
import type { Admin, AdminRole, Tenant } from "../gen/client.js";
import { caseView, loadCase } from "./cases.js";
import { declarationsOf } from "./declarations.js";
import { evidenceView } from "./evidence.js";
import { audit, type Actor } from "./records.js";

const SESSION_MS = 8 * 60 * 60_000;
const LOCK_AFTER = 5;
const LOCK_MS = 15 * 60_000;

/** Who may do what. COMPLIANCE can read everything and decide nothing. */
export const MAY: Record<"decide" | "read" | "openEvidence" | "operate" | "audit" | "settings", AdminRole[]> = {
  read: ["REVIEWER", "SENIOR_REVIEWER", "COMPLIANCE", "TENANT_ADMIN"],
  openEvidence: ["REVIEWER", "SENIOR_REVIEWER", "COMPLIANCE"],
  decide: ["REVIEWER", "SENIOR_REVIEWER"],
  operate: ["SENIOR_REVIEWER", "TENANT_ADMIN"],
  audit: ["SENIOR_REVIEWER", "COMPLIANCE"],
  settings: ["TENANT_ADMIN"],
};

/** Compared with when the address is unknown, so that both cases take the same time. */
let decoy: Promise<string> | undefined;

/** Password and authenticator code together. The answer never says which of the two was wrong. */
export async function signIn(app: App, input: { email: string; password: string; code: string }): Promise<{ token: string; maxAgeMs: number }> {
  const wrong = new ApiError(401, "SIGN_IN_FAILED", "The details are not correct, or the account is locked for a while.");
  const found = await asPlatform(app, (tx) => tx.admin.findUnique({ where: { email: input.email.toLowerCase() }, include: { tenant: true } }));
  const passwordOk = await verifyPassword(input.password, found?.passwordHash ?? (await (decoy ??= hashPassword("decoy"))));
  // An account of a platform's panel has no password and no authenticator, and no address to be found by.
  if (!found || !found.passwordHash || !found.totpEnc) throw wrong;

  const token = await forTenant(app, found.tenantId, async (tx) => {
    await tx.$queryRaw`select id from admins where id = ${found.id}::uuid for update`;
    const admin = await tx.admin.findUniqueOrThrow({ where: { id: found.id } });
    if (admin.disabledAt || (admin.lockedUntil && admin.lockedUntil > app.now())) return null;
    const step = passwordOk && admin.totpEnc ? verifyTotp(open(app.config.masterKey, admin.totpEnc, `admin:${admin.id}:totp`), input.code, admin.totpStep, app.now()) : null;
    const actor: Actor = { type: "admin", id: admin.id };
    if (step === null) {
      const failures = admin.failures + 1;
      const locked = failures >= LOCK_AFTER;
      await tx.admin.update({ where: { id: admin.id }, data: locked ? { failures: 0, lockedUntil: new Date(app.now().getTime() + LOCK_MS) } : { failures } });
      await audit(app, tx, { tenantId: admin.tenantId, actor, action: locked ? "admin.locked" : "admin.sign_in_failed", targetType: "admin", targetId: admin.id });
      return null;
    }
    const session = newToken();
    await tx.admin.update({ where: { id: admin.id }, data: { failures: 0, lockedUntil: null, totpStep: step } });
    await tx.adminSession.create({ data: { id: uuid(), tenantId: admin.tenantId, adminId: admin.id, tokenHash: new Uint8Array(session.hash), expiresAt: new Date(app.now().getTime() + SESSION_MS), createdAt: app.now() } });
    await audit(app, tx, { tenantId: admin.tenantId, actor, action: "admin.sign_in", targetType: "admin", targetId: admin.id });
    return session.token;
  });
  // Thrown out here, after the transaction, so the failure count is really saved.
  if (!token) throw wrong;
  return { token, maxAgeMs: SESSION_MS };
}

export async function findAdmin(app: App, token: string): Promise<{ admin: Admin; tenant: Tenant } | null> {
  const row = await asPlatform(app, (tx) => tx.adminSession.findUnique({ where: { tokenHash: new Uint8Array(sha256(token)) }, include: { admin: { include: { tenant: true } } } }));
  if (!row || row.revokedAt || row.expiresAt <= app.now() || row.admin.disabledAt) return null;
  return { admin: row.admin, tenant: row.admin.tenant };
}

export async function signOut(app: App, token: string): Promise<void> {
  await asPlatform(app, (tx) => tx.adminSession.updateMany({ where: { tokenHash: new Uint8Array(sha256(token)), revokedAt: null }, data: { revokedAt: app.now() } }));
}

interface NewAdmin { email: string; name: string; role: AdminRole; password: string }
/** Null when the address is in use, on this platform or another one. */
export async function addAdmin(app: App, tx: Tx, tenant: Tenant, input: NewAdmin, totpSecret: Buffer, actor: Actor): Promise<string | null> {
  const id = uuid();
  const added = await tx.admin.createMany({
    data: [{ id, tenantId: tenant.id, email: input.email.toLowerCase(), name: input.name, role: input.role, passwordHash: await hashPassword(input.password), totpEnc: new Uint8Array(seal(app.config.masterKey, totpSecret, `admin:${id}:totp`)), createdAt: app.now() }],
    skipDuplicates: true,
  });
  if (added.count !== 1) return null;
  await audit(app, tx, { tenantId: tenant.id, actor, action: "admin.create", targetType: "admin", targetId: id, data: { role: input.role } });
  return id;
}
/**
 * The account of an administrator who works in the platform's own panel, made the first time the platform names them.
 * It starts as a reviewer, the least that can look at a case and decide it; an administrator of this service can
 * change that, or switch the account off, on the staff page. A new name at the platform is taken over.
 */
export async function panelAdmin(app: App, tenant: Tenant, named: { id: string; name: string }, keyId: string): Promise<Admin> {
  const where = { tenantId_externalId: { tenantId: tenant.id, externalId: named.id } };
  return forTenant(app, tenant.id, async (tx) => {
    const known = await tx.admin.findUnique({ where });
    if (known) return known.name === named.name ? known : tx.admin.update({ where: { id: known.id }, data: { name: named.name } });
    const id = uuid();
    const added = await tx.admin.createMany({ data: [{ id, tenantId: tenant.id, externalId: named.id, name: named.name, role: "REVIEWER", createdAt: app.now() }], skipDuplicates: true });
    // Two first requests at the same moment: the other one made it.
    if (added.count !== 1) return tx.admin.findUniqueOrThrow({ where });
    await audit(app, tx, { tenantId: tenant.id, actor: { type: "platform", id: keyId }, action: "admin.create", targetType: "admin", targetId: id, data: { role: "REVIEWER", panel: true } });
    return tx.admin.findUniqueOrThrow({ where: { id } });
  });
}

/** The operator's way, for the first administrator of a platform. */
export async function createAdmin(app: App, tenant: Tenant, input: NewAdmin, totpSecret: Buffer): Promise<string> {
  const id = await forTenant(app, tenant.id, (tx) => addAdmin(app, tx, tenant, input, totpSecret, { type: "platform", id: "cli" }));
  if (!id) throw new Error("This address is in use already.");
  return id;
}

/** Everything a reviewer needs on one screen, except the pictures, which are opened one by one with a reason. */
export async function reviewView(app: App, tx: Tx, tenant: Tenant, id: string, actor: Actor): Promise<object> {
  const c = await loadCase(tx, id);
  const cipher = cipherFor(app, tenant);
  const [evidence, doc, results, notes, consents, timeline, support, calls, names] = [
    await tx.evidence.findMany({ where: { caseId: id }, orderBy: { createdAt: "asc" } }),
    await tx.identityDocument.findFirst({ where: { caseId: id, supersededAt: null }, include: { fields: { orderBy: { createdAt: "asc" } } } }),
    await tx.engineResult.findMany({ where: { caseId: id }, orderBy: { createdAt: "asc" } }),
    await tx.adminNote.findMany({ where: { caseId: id }, orderBy: { createdAt: "asc" }, include: { admin: { select: { name: true } } } }),
    await tx.consent.findMany({ where: { caseId: id }, orderBy: { createdAt: "asc" } }),
    await tx.timelineEvent.findMany({ where: { caseId: id }, orderBy: { createdAt: "asc" } }),
    await tx.supportRequest.findMany({ where: { caseId: id }, orderBy: { createdAt: "asc" } }),
    await tx.call.findMany({ where: { caseId: id }, orderBy: { createdAt: "asc" } }),
    c.decidedById ? await tx.admin.findUnique({ where: { id: c.decidedById }, select: { name: true } }) : null,
  ];
  await audit(app, tx, { tenantId: tenant.id, actor, action: "case.view", targetType: "case", targetId: publicId("case", id), caseId: id });
  return {
    ...caseView(c),
    steps: c.steps.map((s) => ({ id: publicId("step", s.id), type: s.type, status: s.status, attempts: s.attempts, code: s.code })),
    submitted_at: c.submittedAt?.toISOString() ?? null,
    decision: c.decidedAt ? { at: c.decidedAt.toISOString(), by: names?.name ?? null, reason_code: c.decisionReason } : null,
    document: doc && {
      country: doc.country, type: doc.type,
      fields: doc.fields.map((f) => ({ id: publicId("fld", f.id), name: f.name, original: cipher.readText(f.originalEnc, `field:${f.id}:original`), normalized: cipher.readText(f.normalizedEnc, `field:${f.id}:normalized`), source: f.source, calendar: f.calendar, confidence: f.confidence, evidence_id: f.evidenceId && publicId("evd", f.evidenceId), check: f.checkCode })),
    },
    evidence: evidence.map(evidenceView),
    declarations: await declarationsOf(app, tx, tenant, id),
    results: results.map((r) => ({ id: publicId("res", r.id), step: r.stepType, subject: r.subject, evidence_ids: r.evidenceIds.map((e) => publicId("evd", e)), verdict: r.verdict, score: r.score, engine: r.engine, engine_version: r.engineVersion, model_version: r.modelVersion, threshold_version: r.thresholdVersion, quality: r.quality, codes: r.codes, at: r.createdAt.toISOString() })),
    consents: consents.map((x) => ({ kind: x.kind, accepted: x.accepted, version: x.textVersion, language: x.language, at: x.createdAt.toISOString() })),
    support_requests: support.map((s) => ({ id: publicId("sup", s.id), kind: s.kind, at: s.createdAt.toISOString(), handled_at: s.handledAt?.toISOString() ?? null })),
    notes: notes.map((n) => ({ by: n.admin.name, text: cipher.readText(n.bodyEnc, `note:${n.id}`), at: n.createdAt.toISOString() })),
    calls: calls.map((x) => ({ id: publicId("call", x.id), mode: x.mode, language: x.language, created_at: x.createdAt.toISOString(), seconds: x.startedAt && x.endedAt ? Math.round((x.endedAt.getTime() - x.startedAt.getTime()) / 1000) : null, end_reason: x.endReason })),
    timeline: timeline.map((t) => ({ id: publicId("tle", t.id), type: t.type, actor: t.actorType, data: t.data, at: t.createdAt.toISOString() })),
  };
}

export async function addNote(app: App, tx: Tx, tenant: Tenant, caseId: string, adminId: string, text: string): Promise<void> {
  if (!(await tx.case.findUnique({ where: { id: caseId }, select: { id: true } }))) throw notFound();
  const id = uuid();
  await tx.adminNote.create({ data: { id, tenantId: tenant.id, caseId, adminId, bodyEnc: cipherFor(app, tenant).text(text, `note:${id}`), createdAt: app.now() } });
  await audit(app, tx, { tenantId: tenant.id, actor: { type: "admin", id: adminId }, action: "case.note", targetType: "case", targetId: publicId("case", caseId), caseId });
}

/** Marks a call for help as answered. */
export async function handleSupport(app: App, tx: Tx, tenant: Tenant, id: string, actor: Actor): Promise<void> {
  const row = await tx.supportRequest.findUnique({ where: { id } });
  if (!row) throw notFound();
  if (row.handledAt) return;
  await tx.supportRequest.update({ where: { id }, data: { handledAt: app.now() } });
  await audit(app, tx, { tenantId: tenant.id, actor, action: "support.handled", targetType: "support_request", targetId: publicId("sup", id), caseId: row.caseId });
}

/** Sends one event again, with the same id, so the receiver can tell it is not a new one. */
export async function redeliver(app: App, tx: Tx, tenant: Tenant, id: string, actor: Actor): Promise<void> {
  const changed = await tx.webhookDelivery.updateMany({ where: { id, status: { in: ["DEAD", "SENT"] } }, data: { status: "QUEUED", attempts: 0, nextAttemptAt: app.now() } });
  if (changed.count !== 1) throw notFound();
  await audit(app, tx, { tenantId: tenant.id, actor, action: "webhook.redeliver", targetType: "webhook_delivery", targetId: publicId("dlv", id) });
}
