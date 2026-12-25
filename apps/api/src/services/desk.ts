import { ApiError, notFound, publicId, readId, type App, type Prisma, type Tx } from "../core/app.js";
import { OPEN_STATUSES } from "../domain/workflow.js";
import type { Admin, CasePriority, CaseStatus, Tenant } from "../gen/client.js";
import { MAY } from "./admins.js";
import { lockCase, SESSION_MODES, type SessionMode } from "./cases.js";
import { audit, timeline, type Actor } from "./records.js";

export interface CaseFilter {
  status?: CaseStatus;
  from?: Date;
  to?: Date;
  country?: string;
  reason?: string;
  priority?: CasePriority;
  /** Someone's public id, "me", or "none" for cases that nobody has taken. */
  reviewer?: string;
  workflow?: string;
  call_mode?: string;
  escalated?: boolean;
  help?: boolean;
}

/** One meaning of the filters for the list and for the numbers above it. */
function matching(q: CaseFilter, me: Admin): Prisma.CaseWhereInput {
  return {
    ...(q.status ? { status: q.status } : {}),
    ...(q.from || q.to ? { createdAt: { ...(q.from ? { gte: q.from } : {}), ...(q.to ? { lt: q.to } : {}) } } : {}),
    ...(q.country ? { documents: { some: { country: q.country, supersededAt: null } } } : {}),
    ...(q.reason ? { reasonCode: q.reason } : {}), ...(q.priority ? { priority: q.priority } : {}),
    ...(q.reviewer ? { assignedToId: q.reviewer === "none" ? null : q.reviewer === "me" ? me.id : readId("adm", q.reviewer) } : {}),
    ...(q.workflow ? { workflowKey: q.workflow } : {}), ...(q.call_mode ? { callMode: q.call_mode } : {}),
    ...(q.escalated === undefined ? {} : { escalatedAt: q.escalated ? { not: null } : null }),
    ...(q.help ? { support: { some: { handledAt: null } } } : {}),
  };
}

export interface QueueQuery extends CaseFilter { limit: number; cursor?: string }

/** The reviewers' list: the most urgent first, and among those the one that has waited longest. */
export async function queue(tx: Tx, me: Admin, query: QueueQuery): Promise<object> {
  const rows = await tx.case.findMany({
    where: matching(query, me),
    include: { externalUser: { select: { externalId: true } }, assignedTo: { select: { name: true } }, _count: { select: { support: { where: { handledAt: null } } } } },
    orderBy: [{ priority: "asc" }, { id: "asc" }], take: query.limit + 1, ...(query.cursor ? { cursor: { id: readId("case", query.cursor) }, skip: 1 } : {}),
  });
  const items = rows.slice(0, query.limit);
  return {
    items: items.map((c) => ({
      case_id: publicId("case", c.id), external_user_id: c.externalUser.externalId, status: c.status, reason_code: c.reasonCode, priority: c.priority, help_requests: c._count.support,
      assigned_to: c.assignedTo?.name ?? null, escalated: c.escalatedAt !== null,
      created_at: c.createdAt.toISOString(), submitted_at: c.submittedAt?.toISOString() ?? null, due_at: c.dueAt?.toISOString() ?? null,
    })),
    next_cursor: rows.length > query.limit ? publicId("case", items.at(-1)!.id) : null,
  };
}

/** What the filters can be set to: only what exists on this platform. */
export async function filterOptions(tx: Tx): Promise<object> {
  const [reviewers, workflows, reasons, countries] = [
    await tx.admin.findMany({ where: { role: { in: MAY.decide }, disabledAt: null }, orderBy: { name: "asc" }, select: { id: true, name: true, role: true } }),
    await tx.workflow.findMany({ orderBy: { key: "asc" }, select: { key: true } }),
    await tx.case.findMany({ distinct: ["reasonCode"], select: { reasonCode: true }, orderBy: { reasonCode: "asc" } }),
    await tx.identityDocument.findMany({ distinct: ["country"], select: { country: true }, orderBy: { country: "asc" } }),
  ];
  return { reviewers: reviewers.map((a) => ({ id: publicId("adm", a.id), name: a.name, role: a.role })), workflows: workflows.map((w) => w.key), reasons: reasons.map((r) => r.reasonCode), countries: countries.map((c) => c.country) };
}

// ---- Who looks after a case

export async function handling(tx: Tx, me: Admin, id: string): Promise<object> {
  const c = await tx.case.findUnique({ where: { id }, include: { assignedTo: { select: { id: true, name: true } }, escalatedBy: { select: { name: true } } } });
  if (!c) throw notFound();
  return {
    assigned_to: c.assignedTo && { id: publicId("adm", c.assignedTo.id), name: c.assignedTo.name, me: c.assignedTo.id === me.id },
    escalated: c.escalatedAt && { at: c.escalatedAt.toISOString(), by: c.escalatedBy!.name, reason_code: c.escalationReason },
  };
}

const senior = (admin: Pick<Admin, "role">): boolean => admin.role === "SENIOR_REVIEWER";
const mustBeOpen = (c: { status: CaseStatus }): void => { if (!OPEN_STATUSES.includes(c.status)) throw new ApiError(409, "INVALID_TRANSITION", "The case is closed."); };

/** A reviewer takes a case or gives their own back. Giving it to someone else is for those who run the platform's cases. */
export async function assign(app: App, tx: Tx, tenant: Tenant, me: Admin, id: string, to: string | null, actor: Actor): Promise<void> {
  const c = await lockCase(tx, id);
  mustBeOpen(c);
  const next = to === null ? null : to === "me" ? me.id : readId("adm", to);
  if (!MAY.operate.includes(me.role) && ((next !== null && next !== me.id) || (c.assignedToId !== null && c.assignedToId !== me.id))) throw new ApiError(403, "FORBIDDEN", "This case is with someone else.");
  if (next === c.assignedToId) return;
  if (next) {
    const admin = await tx.admin.findUnique({ where: { id: next } });
    if (!admin || admin.disabledAt || !MAY.decide.includes(admin.role)) throw new ApiError(400, "VALIDATION_FAILED", "This person cannot decide about cases.", [{ field: "admin_id", rule: "any.only" }]);
    if (c.escalatedAt && !senior(admin)) throw new ApiError(409, "CASE_ESCALATED", "An escalated case needs a senior reviewer.");
  }
  await tx.case.update({ where: { id }, data: { assignedToId: next } });
  await timeline(app, tx, tenant.id, id, next ? "case.assigned" : "case.released", actor);
  await audit(app, tx, { tenantId: tenant.id, actor, action: "case.assign", targetType: "case", targetId: publicId("case", id), caseId: id, data: { to: next && publicId("adm", next) } });
}

/** From now on only a senior reviewer can decide. Null takes it back, which only a senior reviewer can do. */
export async function escalate(app: App, tx: Tx, tenant: Tenant, me: Admin, id: string, reason: string | null, actor: Actor): Promise<void> {
  const c = await lockCase(tx, id);
  mustBeOpen(c);
  if ((reason !== null) === (c.escalatedAt !== null)) throw new ApiError(409, "INVALID_TRANSITION", reason ? "The case is escalated already." : "The case is not escalated.");
  if (!reason && !senior(me)) throw new ApiError(403, "FORBIDDEN", "Only a senior reviewer can do this.");
  const holder = c.assignedToId ? await tx.admin.findUnique({ where: { id: c.assignedToId } }) : null;
  await tx.case.update({
    where: { id },
    data: reason ? { escalatedAt: app.now(), escalatedById: me.id, escalationReason: reason, ...(holder && !senior(holder) ? { assignedToId: null } : {}) } : { escalatedAt: null, escalatedById: null, escalationReason: null },
  });
  await timeline(app, tx, tenant.id, id, reason ? "case.escalated" : "case.deescalated", actor, reason ? { reason_code: reason } : {});
  await audit(app, tx, { tenantId: tenant.id, actor, action: "case.escalate", targetType: "case", targetId: publicId("case", id), caseId: id, data: { reason_code: reason } });
}

// ---- The numbers

const median = (values: number[]): number | null => {
  const sorted = values.toSorted((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length ? Math.round(sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2) : null;
};
const seconds = (from: Date, to: Date): number => (to.getTime() - from.getTime()) / 1000;

/**
 * About the cases that were created in the time asked for, whatever happened to them later.
 * ponytail: reads the times of all of them. Add them up in the database when a platform has some hundred thousand in a year.
 */
export async function overview(app: App, tx: Tx, me: Admin, filter: CaseFilter): Promise<object> {
  const where = matching(filter, me);
  const cases = await tx.case.findMany({ where, select: { status: true, createdAt: true, submittedAt: true, decidedAt: true, escalatedAt: true } });
  const calls = await tx.call.findMany({ where: { case: where }, select: { mode: true, startedAt: true, endedAt: true, faceSeconds: true, endReason: true } });
  const recordings = await tx.recording.groupBy({ by: ["status"], where: { case: where }, _count: true });
  const recorded = (...status: string[]): number => recordings.filter((r) => status.includes(r.status)).reduce((sum, r) => sum + r._count, 0);
  const submitted = cases.filter((c) => c.submittedAt);
  const by_status = Object.fromEntries(OPEN_STATUSES.concat("APPROVED", "REJECTED", "EXPIRED", "CANCELLED").map((s) => [s, cases.filter((c) => c.status === s).length]));
  return {
    total: cases.length, by_status,
    active_sessions: await tx.session.count({ where: { case: where, status: "ACTIVE", expiresAt: { gt: app.now() } } }),
    escalated: cases.filter((c) => c.escalatedAt && OPEN_STATUSES.includes(c.status)).length,
    help_waiting: await tx.supportRequest.count({ where: { case: where, handledAt: null } }),
    submitted: submitted.length,
    // The middle one, not the average: one user who comes back after two weeks would move that by days.
    median_seconds_to_submit: median(submitted.map((c) => seconds(c.createdAt, c.submittedAt!))),
    median_seconds_to_decide: median(cases.filter((c) => c.submittedAt && c.decidedAt).map((c) => seconds(c.submittedAt!, c.decidedAt!))),
    calls: {
      ...Object.fromEntries(SESSION_MODES.map((mode) => [mode, calls.filter((c) => c.startedAt && c.mode === mode).length])) as Record<SessionMode, number>,
      // Of calls. A chat stays open for the whole verification and costs nothing by the minute.
      seconds: Math.round(calls.reduce((sum, c) => sum + (c.mode !== "chat" && c.startedAt && c.endedAt ? seconds(c.startedAt, c.endedAt) : 0), 0)), face_seconds: calls.reduce((sum, c) => sum + c.faceSeconds, 0),
      failed: calls.filter((c) => c.endReason === "PROVIDER_FAILURE").length,
    },
    recordings: { complete: recorded("COMPLETED"), partial: recorded("PARTIAL"), failed: recorded("FAILED") },
  };
}
