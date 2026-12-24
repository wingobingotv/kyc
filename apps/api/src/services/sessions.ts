import { ApiError, asPlatform, forTenant, publicId, type App, type Tx } from "../core/app.js";
import { newToken, sha256, uuid } from "../core/crypto.js";
import { isDone } from "../domain/workflow.js";
import type { Session, Tenant } from "../gen/client.js";
import { lockCase, transition } from "./cases.js";
import { audit, ENGINE, type Actor } from "./records.js";

const GRANT_MS = 60_000;
const SESSION_MS = 2 * 60 * 60_000;

/** The platform asks for this right after its own login check, and sends the browser to `redirect_url` at once. */
export async function createSession(
  app: App, tx: Tx, tenant: Tenant, caseId: string, input: { external_user_id: string; return_url: string }, actor: Actor,
): Promise<{ session_id: string; redirect_url: string; expires_at: string }> {
  const c = await lockCase(tx, caseId);
  // Both must match: a mistake in the platform must not open one user's case for another.
  if (c.externalUser.externalId !== input.external_user_id) throw new ApiError(404, "NOT_FOUND", "Not found.");
  if (["EXPIRED", "CANCELLED"].includes(c.status)) throw new ApiError(409, "CASE_CLOSED", "The case is closed.");
  if (!tenant.returnOrigins.includes(new URL(input.return_url).origin)) throw new ApiError(400, "VALIDATION_FAILED", "return_url is not on the allow-list.");
  const { token, hash } = newToken();
  const id = uuid();
  const expiresAt = new Date(app.now().getTime() + GRANT_MS);
  await tx.session.create({ data: { id, tenantId: tenant.id, caseId, returnUrl: input.return_url, expiresAt, createdAt: app.now() } });
  await tx.authGrant.create({ data: { id: uuid(), tenantId: tenant.id, sessionId: id, tokenHash: new Uint8Array(hash), expiresAt } });
  await audit(app, tx, { tenantId: tenant.id, actor, action: "session.create", targetType: "session", targetId: publicId("ses", id), caseId });
  // In the fragment, which browsers send to no server and leave out of the Referer header.
  return { session_id: publicId("ses", id), redirect_url: `${app.config.webOrigin}/start#grant=${token}`, expires_at: expiresAt.toISOString() };
}

const invalidGrant = (): ApiError => new ApiError(401, "GRANT_INVALID", "The link has expired or was already used.");

export async function exchangeGrant(app: App, grant: string): Promise<{ token: string; maxAgeMs: number }> {
  const found = await asPlatform(app, (tx) =>
    tx.authGrant.findUnique({ where: { tokenHash: new Uint8Array(sha256(grant)) }, include: { session: { include: { case: { include: { externalUser: { include: { tenant: true } } } } } } } }));
  if (!found) throw invalidGrant();
  const tenant = found.session.case.externalUser.tenant;
  return forTenant(app, tenant.id, async (tx) => {
    const c = await lockCase(tx, found.session.caseId);
    const used = await tx.authGrant.updateMany({ where: { id: found.id, usedAt: null, expiresAt: { gt: app.now() } }, data: { usedAt: app.now() } });
    const session = await tx.session.findUnique({ where: { id: found.sessionId } });
    if (used.count !== 1 || session?.status !== "CREATED") throw invalidGrant();
    // One device at a time: the newest sign-in wins.
    await tx.session.updateMany({ where: { caseId: c.id, id: { not: session.id }, status: { in: ["ACTIVE", "DISCONNECTED"] } }, data: { status: "REVOKED" } });
    const { token, hash } = newToken();
    await tx.session.update({ where: { id: session.id }, data: { status: "ACTIVE", tokenHash: new Uint8Array(hash), expiresAt: new Date(app.now().getTime() + SESSION_MS), lastSeenAt: app.now() } });
    await audit(app, tx, { tenantId: tenant.id, actor: { type: "user", id: null }, action: "session.start", targetType: "session", targetId: publicId("ses", session.id), caseId: c.id });
    if (["REQUIRED", "INVITED", "RESUBMISSION_REQUIRED"].includes(c.status)) {
      const next = await transition(app, tx, tenant, c, "IN_PROGRESS", ENGINE);
      await activateNext(tx, next.steps);
    }
    return { token, maxAgeMs: SESSION_MS };
  });
}

export async function activateNext(tx: Tx, steps: { id: string; type: string; status: string; position: number }[]): Promise<void> {
  const next = [...steps].sort((a, b) => a.position - b.position).find((s) => !isDone(s.status as never));
  if (next?.status === "PENDING") await tx.step.update({ where: { id: next.id }, data: { status: "ACTIVE" } });
}

export async function findUserSession(app: App, token: string): Promise<{ session: Session; tenant: Tenant } | null> {
  const row = await asPlatform(app, (tx) =>
    tx.session.findUnique({ where: { tokenHash: new Uint8Array(sha256(token)) }, include: { case: { include: { externalUser: { include: { tenant: true } } } } } }));
  if (!row || row.status !== "ACTIVE" || row.expiresAt <= app.now()) return null;
  return { session: row, tenant: row.case.externalUser.tenant };
}

export async function revokeSession(app: App, tx: Tx, tenant: Tenant, id: string, actor: Actor): Promise<Session> {
  await tx.session.updateMany({ where: { id, status: { in: ["CREATED", "ACTIVE", "DISCONNECTED"] } }, data: { status: "REVOKED" } });
  const session = await tx.session.findUnique({ where: { id } });
  if (!session) throw new ApiError(404, "NOT_FOUND", "Not found.");
  await audit(app, tx, { tenantId: tenant.id, actor, action: "session.revoke", targetType: "session", targetId: publicId("ses", id), caseId: session.caseId });
  return session;
}

export const sessionView = (s: Session): object => ({
  id: publicId("ses", s.id), case_id: publicId("case", s.caseId), status: s.status, expires_at: s.expiresAt.toISOString(),
});
