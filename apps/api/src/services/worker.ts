import { asPlatform, cipherFor, forTenant, type App } from "../core/app.js";
import { newToken, uuid } from "../core/crypto.js";
import { OUTBOUND, signRequest } from "../core/signing.js";
import { isDone, OPEN_STATUSES, USER_STATUSES } from "../domain/workflow.js";
import { renderMail, type MailKind } from "../email/render.js";
import type { Tenant } from "../gen/client.js";
import { closeAccess, lockCase, scheduleDeletion, transition } from "./cases.js";
import { readObject } from "./evidence.js";
import { queueNotification } from "./notifications.js";
import { audit, ENGINE } from "./records.js";

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
/** 10 s, 1 min, 5 min, 30 min, 2 h, 6 h, then every 12 h: about three days in all. */
export const WEBHOOK_DELAYS = [10 * SECOND, MINUTE, 5 * MINUTE, 30 * MINUTE, 2 * HOUR, 6 * HOUR, 12 * HOUR, 12 * HOUR, 12 * HOUR, 12 * HOUR, 12 * HOUR];
const JOB_DELAYS = [10 * SECOND, MINUTE, 5 * MINUTE, 30 * MINUTE];
const MAIL_DELAYS = [MINUTE, 5 * MINUTE, 30 * MINUTE, 2 * HOUR, 6 * HOUR];
/** How long a claimed row is left alone. If the worker dies, another one picks it up after this. */
const LEASE = 2 * MINUTE;

type Queue = "webhook_deliveries" | "notifications" | "jobs";
interface Claimed { id: string; tenant_id: string; attempts: number }

/** Takes due rows. Two workers can run at once: a row being taken is skipped by the other. */
async function claim(app: App, table: Queue, limit = 20): Promise<Claimed[]> {
  const now = app.now();
  const lease = new Date(now.getTime() + LEASE);
  return asPlatform(app, (tx) => tx.$queryRawUnsafe<Claimed[]>(
    `update ${table} set attempts = attempts + 1, next_attempt_at = $1 where id in (
       select id from ${table} where status = 'QUEUED' and next_attempt_at <= $2 order by next_attempt_at limit $3 for update skip locked
     ) returning id, tenant_id, attempts`, lease, now, limit));
}

const tenantOf = (app: App, id: string): Promise<Tenant> => asPlatform(app, (tx) => tx.tenant.findUniqueOrThrow({ where: { id } }));
const retryAt = (app: App, delays: number[], attempts: number): Date | null => {
  const delay = delays[attempts - 1];
  return delay === undefined ? null : new Date(app.now().getTime() + delay);
};
/** The kind of failure only. A message can repeat an address or a URL. */
const reason = (err: unknown): string => (err as { code?: string }).code ?? (err instanceof Error ? err.name : "Error");

export async function deliverWebhooks(app: App): Promise<number> {
  const rows = await claim(app, "webhook_deliveries");
  await Promise.all(rows.map(async (row) => {
    const delivery = await forTenant(app, row.tenant_id, (tx) => tx.webhookDelivery.findUniqueOrThrow({ where: { id: row.id }, include: { event: true, endpoint: true } }));
    const body = Buffer.from(JSON.stringify(delivery.event.payload));
    const url = new URL(delivery.endpoint.url);
    let status: number | null = null;
    let error: string | null = null;
    try {
      const signed = signRequest(app.config.signingKey, app.config.signingKeyId, { context: OUTBOUND, method: "POST", path: url.pathname + url.search, body }, app.now());
      status = await app.webhooks.send(delivery.endpoint.url, { "content-type": "application/json", "user-agent": "WingoBingo-KYC/1", ...signed }, body);
    } catch (err) {
      error = reason(err);
    }
    const ok = status !== null && status >= 200 && status < 300;
    const next = ok ? null : retryAt(app, WEBHOOK_DELAYS, row.attempts);
    await forTenant(app, row.tenant_id, (tx) => tx.webhookDelivery.update({
      where: { id: row.id },
      data: {
        lastStatusCode: status, lastError: error,
        ...(ok ? { status: "SENT", deliveredAt: app.now() } : next ? { nextAttemptAt: next } : { status: "DEAD" }),
      },
    }));
    if (!ok) app.log[next ? "warn" : "error"]({ delivery: row.id, attempts: row.attempts, status, error }, next ? "webhook failed, will retry" : "webhook dead");
  }));
  return rows.length;
}

export async function sendNotifications(app: App): Promise<number> {
  const rows = await claim(app, "notifications");
  for (const row of rows) {
    const tenant = await tenantOf(app, row.tenant_id);
    // Everything needed is decided and stored first. No transaction is open while the mail server is being waited for.
    const mail = await forTenant(app, tenant.id, async (tx) => {
      const n = await tx.notification.findUniqueOrThrow({ where: { id: row.id }, include: { case: { include: { externalUser: true } } } });
      const { externalUser } = n.case;
      const waiting = USER_STATUSES.includes(n.case.status);
      const wantsUser = ["INVITATION", "REMINDER", "RESUBMISSION"].includes(n.kind);
      const skip = !externalUser.emailEnc ? "NO_ADDRESS" : !app.mailer.configured ? "MAIL_NOT_CONFIGURED" : wantsUser && !waiting ? "NO_LONGER_NEEDED" : null;
      if (skip) {
        await tx.notification.update({ where: { id: n.id }, data: { status: "SUPPRESSED", lastError: skip } });
        return null;
      }
      let link = n.kind === "REJECTED" ? tenant.supportUrl : tenant.loginUrl;
      if (wantsUser) {
        const { token, hash } = newToken();
        const expiresAt = n.case.dueAt ?? new Date(app.now().getTime() + 30 * 24 * HOUR);
        await tx.invitation.create({ data: { id: uuid(), tenantId: tenant.id, caseId: n.case.id, tokenHash: new Uint8Array(hash), expiresAt } });
        link = `${app.config.webOrigin}/verify/${token}`;
      }
      const to = cipherFor(app, tenant).readText(externalUser.emailEnc!, `user:${externalUser.id}:email`);
      return { caseId: n.case.id, ...renderMail(n.kind as MailKind, n.case.language, to, { platform: tenant.name, link, dueAt: n.case.dueAt }) };
    });
    if (!mail) continue;
    const { caseId, ...message } = mail;
    let error: string | null = null;
    try {
      await app.mailer.send(message);
    } catch (err) {
      error = reason(err);
    }
    await forTenant(app, tenant.id, async (tx) => {
      if (error) {
        const next = retryAt(app, MAIL_DELAYS, row.attempts);
        await tx.notification.update({ where: { id: row.id }, data: { lastError: error, ...(next ? { nextAttemptAt: next } : { status: "FAILED" }) } });
        return;
      }
      await tx.notification.update({ where: { id: row.id }, data: { status: "SENT", sentAt: app.now(), lastError: null } });
      const c = await lockCase(tx, caseId);
      if (c.status === "REQUIRED") await transition(app, tx, tenant, c, "INVITED", ENGINE);
    });
  }
  return rows.length;
}

/** The checks that follow a submission. Whatever they say, the case ends up with a person. */
export async function processCases(app: App): Promise<number> {
  const rows = await claim(app, "jobs", 5);
  for (const row of rows) {
    const tenant = await tenantOf(app, row.tenant_id);
    try {
      await processCase(app, tenant, row.id);
    } catch (err) {
      const next = retryAt(app, JOB_DELAYS, row.attempts);
      app.log.error({ job: row.id, attempts: row.attempts, error: reason(err) }, next ? "job failed, will retry" : "job dead");
      await forTenant(app, tenant.id, async (tx) => {
        const job = await tx.job.update({ where: { id: row.id }, data: { lastError: reason(err), ...(next ? { nextAttemptAt: next } : { status: "DEAD" }) } });
        if (next) return;
        // Our failure, not the user's: it is recorded as technical and handed to a person, never turned into a rejection.
        let c = await lockCase(tx, job.caseId);
        if (c.status === "SUBMITTED") c = await transition(app, tx, tenant, c, "PROCESSING", ENGINE);
        if (c.status !== "PROCESSING") return;
        await tx.step.updateMany({ where: { caseId: c.id, status: { in: ["PENDING", "ACTIVE", "CHECKING"] } }, data: { status: "NEEDS_REVIEW", code: "TECHNICAL_ERROR" } });
        c = await transition(app, tx, tenant, c, "TECHNICAL_ERROR", ENGINE);
        await transition(app, tx, tenant, c, "UNDER_REVIEW", ENGINE);
      });
    }
  }
  return rows.length;
}

async function processCase(app: App, tenant: Tenant, jobId: string): Promise<void> {
  const start = await forTenant(app, tenant.id, async (tx) => {
    const job = await tx.job.findUniqueOrThrow({ where: { id: jobId } });
    let c = await lockCase(tx, job.caseId);
    if (c.status === "SUBMITTED") c = await transition(app, tx, tenant, c, "PROCESSING", ENGINE);
    return { c, evidence: await tx.evidence.findMany({ where: { caseId: c.id, supersededAt: null } }) };
  });
  const finish = (tx: Parameters<Parameters<typeof forTenant>[2]>[0]): Promise<unknown> => tx.job.update({ where: { id: jobId }, data: { status: "SUCCEEDED", lastError: null } });
  if (start.c.status !== "PROCESSING") {
    await forTenant(app, tenant.id, finish);
    return;
  }

  const files = new Map<string, Buffer>();
  for (const e of start.evidence) files.set(e.kind, await readObject(app, tenant, e));
  const face = start.c.steps.find((s) => s.type === "FACE_MATCHING");
  const [front, selfie] = [files.get("DOCUMENT_FRONT"), files.get("SELFIE")];
  const match = face && !isDone(face.status) && front && selfie ? await app.faceMatch.evaluate([front, selfie]) : null;

  await forTenant(app, tenant.id, async (tx) => {
    const c = await lockCase(tx, start.c.id);
    if (c.status !== "PROCESSING") return;
    if (face && !isDone(face.status)) {
      if (match) await tx.engineResult.create({ data: { id: uuid(), tenantId: tenant.id, caseId: c.id, stepType: "FACE_MATCHING", ...match, createdAt: app.now() } });
      const code = match ? (match.verdict === "PASS" ? null : match.verdict) : "EVIDENCE_MISSING";
      await tx.step.update({ where: { id: face.id }, data: { status: code ? "NEEDS_REVIEW" : "PASSED", code } });
    }
    // Every file was read back, decrypted and matched with its hash above; a mismatch would have failed the job.
    await tx.step.updateMany({ where: { caseId: c.id, type: "EVIDENCE_VALIDATION" }, data: { status: "PASSED", code: null } });
    await transition(app, tx, tenant, c, "UNDER_REVIEW", ENGINE);
    await finish(tx);
  });
}

export async function expireCases(app: App): Promise<number> {
  const due = await asPlatform(app, (tx) => tx.case.findMany({ where: { status: { in: USER_STATUSES }, dueAt: { lte: app.now() } }, select: { id: true, tenantId: true }, take: 100 }));
  for (const { id, tenantId } of due) {
    const tenant = await tenantOf(app, tenantId);
    await forTenant(app, tenantId, async (tx) => {
      const c = await lockCase(tx, id);
      if (!USER_STATUSES.includes(c.status) || !c.dueAt || c.dueAt > app.now()) return;
      const next = await transition(app, tx, tenant, c, "EXPIRED", ENGINE);
      await closeAccess(app, tx, id);
      await scheduleDeletion(app, tx, tenant, next);
    });
  }
  return due.length;
}

/** One reminder per configured moment. If several moments have passed, only the nearest to the deadline is sent. */
export async function queueReminders(app: App): Promise<void> {
  const tenants = await asPlatform(app, (tx) => tx.tenant.findMany());
  for (const tenant of tenants) {
    const hours = [...tenant.reminderHours].sort((a, b) => a - b);
    const furthest = hours.at(-1);
    if (furthest === undefined) continue;
    await forTenant(app, tenant.id, async (tx) => {
      const cases = await tx.case.findMany({ where: { sendEmail: true, status: { in: USER_STATUSES }, dueAt: { gt: app.now(), lte: new Date(app.now().getTime() + furthest * HOUR) } }, take: 500 });
      for (const c of cases) {
        const left = (c.dueAt!.getTime() - app.now().getTime()) / HOUR;
        const mark = hours.find((h) => left <= h)!;
        // A case created inside the reminder window has just had its invitation.
        if (c.createdAt.getTime() > c.dueAt!.getTime() - mark * HOUR) continue;
        await queueNotification(app, tx, c, "REMINDER", `${c.dueAt!.toISOString()}:${mark}`);
      }
    });
  }
}

/** Deletes files whose time has passed. The row stays, without the file, so that the record is still complete. */
export async function deleteExpiredEvidence(app: App): Promise<number> {
  const due = await asPlatform(app, (tx) => tx.evidence.findMany({ where: { deletedAt: null, deleteAfter: { lte: app.now() }, case: { status: { notIn: OPEN_STATUSES } } }, take: 100 }));
  for (const e of due) {
    await app.storage.delete(e.objectKey);
    await forTenant(app, e.tenantId, async (tx) => {
      await tx.evidence.update({ where: { id: e.id }, data: { deletedAt: app.now() } });
      await audit(app, tx, { tenantId: e.tenantId, actor: ENGINE, action: "evidence.delete", targetType: "evidence", targetId: e.id, caseId: e.caseId, data: { kind: e.kind } });
    });
  }
  return due.length;
}

export async function cleanUp(app: App): Promise<void> {
  const now = app.now();
  await asPlatform(app, async (tx) => {
    await tx.nonce.deleteMany({ where: { expiresAt: { lt: now } } });
    await tx.idempotencyKey.deleteMany({ where: { createdAt: { lt: new Date(now.getTime() - 24 * HOUR) } } });
    await tx.session.updateMany({ where: { status: { in: ["CREATED", "ACTIVE", "DISCONNECTED"] }, expiresAt: { lt: now } }, data: { status: "EXPIRED" } });
  });
}
