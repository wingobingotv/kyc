import { sha256Hex, uuid } from "../core/crypto.js";
import { type App, type Prisma, type Tx } from "../core/app.js";
import type { ActorType } from "../domain/workflow.js";

export interface Actor {
  type: ActorType;
  id: string | null;
}
export const ENGINE: Actor = { type: "engine", id: null };

export interface AuditInput {
  tenantId: string;
  actor: Actor;
  action: string;
  targetType: string;
  targetId: string;
  caseId?: string;
  data?: Prisma.InputJsonObject;
}

/** Key order must not matter: PostgreSQL's jsonb does not keep it. */
function stable(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stable).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.entries(value).filter(([, v]) => v !== undefined).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => `${JSON.stringify(k)}:${stable(v)}`).join(",")}}`;
  }
  return JSON.stringify(value ?? null);
}

interface Hashed {
  seq: number;
  actorType: string;
  actorId: string | null;
  action: string;
  targetType: string;
  targetId: string;
  data: unknown;
  createdAt: Date;
  prevHash: string;
}
export const auditHash = (e: Hashed): string =>
  sha256Hex(stable([e.prevHash, e.seq, e.actorType, e.actorId, e.action, e.targetType, e.targetId, e.data, e.createdAt.toISOString()]));

/**
 * Appends to the tenant's audit chain. Each entry holds the previous entry's hash, so a
 * changed or removed row shows. Runs in the caller's transaction: no change without its record.
 * `data` must never hold personal data: ids and codes only.
 */
export async function audit(app: App, tx: Tx, input: AuditInput): Promise<void> {
  await tx.$executeRaw`insert into audit_heads (tenant_id, seq, hash) values (${input.tenantId}::uuid, 0, '') on conflict do nothing`;
  const [head] = await tx.$queryRaw<{ seq: number; hash: string }[]>`select seq, hash from audit_heads where tenant_id = ${input.tenantId}::uuid for update`;
  const entry = {
    seq: head!.seq + 1,
    actorType: input.actor.type,
    actorId: input.actor.id,
    action: input.action,
    targetType: input.targetType,
    targetId: input.targetId,
    data: input.data ?? {},
    createdAt: app.now(),
    prevHash: head!.hash,
  };
  const hash = auditHash(entry);
  await tx.auditEvent.create({ data: { id: uuid(), tenantId: input.tenantId, caseId: input.caseId ?? null, ...entry, hash } });
  await tx.auditHead.update({ where: { tenantId: input.tenantId }, data: { seq: entry.seq, hash } });
}

export async function timeline(app: App, tx: Tx, tenantId: string, caseId: string, type: string, actor: Actor, data: Prisma.InputJsonObject = {}): Promise<void> {
  await tx.timelineEvent.create({ data: { id: uuid(), tenantId, caseId, type, actorType: actor.type, data, createdAt: app.now() } });
}
