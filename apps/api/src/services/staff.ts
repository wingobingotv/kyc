import { randomBytes } from "node:crypto";
import { ApiError, notFound, publicId, readId, type App, type Tx } from "../core/app.js";
import { base32, hashPassword, seal } from "../core/crypto.js";
import type { Admin, AdminRole, Prisma, Tenant } from "../gen/client.js";
import { addAdmin, MAY } from "./admins.js";
import { audit, auditHash, type Actor } from "./records.js";

/** Shown once, stored nowhere. The person changes nothing about it alone: an administrator can make a new one at any time. */
export interface NewAccess { password: string; authenticator: string }
export function newAccess(email: string): { access: NewAccess; secret: Buffer } {
  const secret = randomBytes(20);
  return { secret, access: { password: randomBytes(15).toString("base64url"), authenticator: `otpauth://totp/WingoBingo%20KYC:${encodeURIComponent(email)}?secret=${base32(secret)}&issuer=WingoBingo%20KYC` } };
}

export async function listStaff(app: App, tx: Tx, me: Admin): Promise<object[]> {
  const rows = await tx.admin.findMany({ orderBy: { name: "asc" }, include: { sessions: { orderBy: { createdAt: "desc" }, take: 1, select: { createdAt: true } }, _count: { select: { assigned: { where: { decidedAt: null } } } } } });
  return rows.map((a) => ({
    id: publicId("adm", a.id), name: a.name, email: a.email, panel: a.externalId !== null, role: a.role, active: a.disabledAt === null, locked: a.lockedUntil !== null && a.lockedUntil > app.now(), me: a.id === me.id,
    last_sign_in: a.sessions[0]?.createdAt.toISOString() ?? null, open_cases: a._count.assigned, created_at: a.createdAt.toISOString(),
  }));
}

export async function addStaff(app: App, tx: Tx, tenant: Tenant, input: { name: string; email: string; role: AdminRole }, actor: Actor): Promise<object> {
  const { access, secret } = newAccess(input.email);
  // Nothing is said about where the address is in use: it could be another platform.
  const added = await addAdmin(app, tx, tenant, { ...input, password: access.password }, secret, actor);
  if (!added) throw new ApiError(400, "VALIDATION_FAILED", "This address cannot be used.", [{ field: "email", rule: "any.unique" }]);
  return { id: publicId("adm", added), ...access };
}

async function other(tx: Tx, me: Admin, id: string): Promise<Admin> {
  await tx.$queryRaw`select id from admins where id = ${id}::uuid for update`;
  const admin = await tx.admin.findUnique({ where: { id } });
  if (!admin) throw notFound();
  // Whoever is signed in stays an administrator, so there is always one left.
  if (admin.id === me.id) throw new ApiError(409, "OWN_ACCOUNT", "Another administrator has to do this.");
  return admin;
}
const signOutEverywhere = (app: App, tx: Tx, adminId: string): Promise<unknown> => tx.adminSession.updateMany({ where: { adminId, revokedAt: null }, data: { revokedAt: app.now() } });

export async function changeStaff(app: App, tx: Tx, tenant: Tenant, me: Admin, id: string, input: { role: AdminRole; active: boolean }, actor: Actor): Promise<void> {
  const before = await other(tx, me, id);
  // Someone who works in the platform's panel reviews there, and nothing else: the settings and the staff are managed here, by people who sign in here.
  if (before.externalId !== null && !MAY.decide.includes(input.role)) throw new ApiError(409, "PANEL_ACCOUNT", "An administrator of the platform's panel can only be a reviewer or a senior reviewer.");
  await tx.admin.update({ where: { id }, data: { role: input.role, disabledAt: input.active ? null : before.disabledAt ?? app.now() } });
  if (!input.active || input.role !== before.role) await signOutEverywhere(app, tx, id);
  // Cases must not wait for someone who can no longer decide about them.
  const released = !input.active || !MAY.decide.includes(input.role) ? (await tx.case.updateMany({ where: { assignedToId: id, decidedAt: null }, data: { assignedToId: null } })).count
    : input.role !== "SENIOR_REVIEWER" ? (await tx.case.updateMany({ where: { assignedToId: id, decidedAt: null, escalatedAt: { not: null } }, data: { assignedToId: null } })).count : 0;
  await audit(app, tx, { tenantId: tenant.id, actor, action: "admin.change", targetType: "admin", targetId: publicId("adm", id), data: { before: { role: before.role, active: before.disabledAt === null }, after: { ...input }, released_cases: released } });
}

/** For someone who has lost the password or the telephone. */
export async function renewAccess(app: App, tx: Tx, tenant: Tenant, me: Admin, id: string, actor: Actor): Promise<NewAccess> {
  const admin = await other(tx, me, id);
  if (admin.email === null) throw new ApiError(409, "PANEL_ACCOUNT", "An administrator of the platform's panel does not sign in here.");
  const { access, secret } = newAccess(admin.email);
  await tx.admin.update({ where: { id }, data: { passwordHash: await hashPassword(access.password), totpEnc: new Uint8Array(seal(app.config.masterKey, secret, `admin:${id}:totp`)), totpStep: 0, failures: 0, lockedUntil: null } });
  await signOutEverywhere(app, tx, id);
  await audit(app, tx, { tenantId: tenant.id, actor, action: "admin.renew_access", targetType: "admin", targetId: publicId("adm", id) });
  return access;
}

// ---- The audit log

export interface AuditQuery { action?: string; admin?: string; from?: Date; to?: Date; limit: number; cursor?: string }
export async function auditLog(tx: Tx, q: AuditQuery): Promise<object> {
  const where: Prisma.AuditEventWhereInput = {
    ...(q.action ? { action: q.action } : {}), ...(q.admin ? { actorType: "admin", actorId: readId("adm", q.admin) } : {}),
    ...(q.from || q.to ? { createdAt: { ...(q.from ? { gte: q.from } : {}), ...(q.to ? { lt: q.to } : {}) } } : {}), ...(q.cursor ? { seq: { lt: Number(q.cursor) } } : {}),
  };
  const rows = await tx.auditEvent.findMany({ where, orderBy: { seq: "desc" }, take: q.limit + 1 });
  const items = rows.slice(0, q.limit);
  const people = new Map((await tx.admin.findMany({ select: { id: true, name: true } })).map((a) => [a.id, a.name]));
  return {
    items: items.map((e) => ({ seq: e.seq, at: e.createdAt.toISOString(), actor_type: e.actorType, by: (e.actorType === "admin" && people.get(e.actorId ?? "")) || null, action: e.action, target_type: e.targetType, target: e.targetId, case_id: e.caseId && publicId("case", e.caseId), data: e.data })),
    next_cursor: rows.length > q.limit ? String(items.at(-1)!.seq) : null,
  };
}
export async function auditFilters(tx: Tx): Promise<object> {
  return {
    actions: (await tx.auditEvent.findMany({ distinct: ["action"], select: { action: true }, orderBy: { action: "asc" } })).map((e) => e.action),
    people: (await tx.admin.findMany({ orderBy: { name: "asc" }, select: { id: true, name: true } })).map((a) => ({ id: publicId("adm", a.id), name: a.name })),
  };
}

/** Works every hash out again. `broken_at`: the first entry that was changed, or before which one is missing. */
export async function checkAudit(tx: Tx, tenant: Tenant): Promise<object> {
  const head = await tx.auditHead.findUnique({ where: { tenantId: tenant.id } });
  let [seq, hash] = [0, ""];
  for (;;) {
    const rows = await tx.auditEvent.findMany({ where: { seq: { gt: seq } }, orderBy: { seq: "asc" }, take: 1000 });
    for (const e of rows) {
      if (e.seq !== seq + 1 || e.prevHash !== hash || auditHash(e) !== e.hash) return { entries: head?.seq ?? 0, broken_at: seq + 1 };
      [seq, hash] = [e.seq, e.hash];
    }
    if (rows.length < 1000) break;
  }
  // The end can be missing too.
  return { entries: seq, broken_at: seq !== (head?.seq ?? 0) || hash !== (head?.hash ?? "") ? seq + 1 : null };
}
