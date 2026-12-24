import { ApiError, notFound, publicId, type App, type Prisma, type Tx } from "../core/app.js";
import { uuid } from "../core/crypto.js";
import type { Officer, Tenant } from "../gen/client.js";
import { audit, type Actor } from "./records.js";

export interface OfficerVoice {
  /** What the officer calls itself in this language. */
  name: string;
  /** Null: the voice that the server is set up with. */
  azure: string | null;
  elevenlabs: string | null;
  /** 1 is normal. */
  rate: number;
}
export interface OfficerDefinition {
  /** For the administrators only. */
  title: string;
  active: boolean;
  /** The lowest number that fits is taken. */
  position: number;
  /** By language of the call. */
  voices: Record<string, OfficerVoice>;
  /** Empty: every workflow. */
  workflows: string[];
  avatar: string | null;
  /** Tone only. The fixed rules of the prompt stand above it, and it gives no tool and no knowledge. */
  manner: string;
}

const definitionOf = (o: Officer): OfficerDefinition => ({ title: o.title, active: o.active, position: o.position, voices: o.voices as unknown as OfficerDefinition["voices"], workflows: o.workflows, avatar: o.avatar, manner: o.manner });
const view = (o: Officer): object => ({ id: publicId("off", o.id), version: o.version, ...definitionOf(o) });

export const listOfficers = async (tx: Tx): Promise<object[]> => (await tx.officer.findMany({ orderBy: [{ position: "asc" }, { createdAt: "asc" }] })).map(view);

export async function saveOfficer(app: App, tx: Tx, tenant: Tenant, id: string | null, expected: number | null, d: OfficerDefinition, actor: Actor): Promise<object> {
  const known = (await tx.workflow.findMany({ select: { key: true } })).map((w) => w.key);
  if (d.workflows.some((w) => !known.includes(w))) throw new ApiError(400, "VALIDATION_FAILED", "The workflow does not exist.", [{ field: "workflows", rule: "any.only" }]);
  const same = await tx.officer.findUnique({ where: { tenantId_title: { tenantId: tenant.id, title: d.title } } });
  if (same && same.id !== id) throw new ApiError(400, "VALIDATION_FAILED", "Another officer has this title.", [{ field: "title", rule: "any.unique" }]);
  const data = { ...d, voices: d.voices as unknown as Prisma.InputJsonObject };
  let officer: Officer;
  if (id) {
    const changed = await tx.officer.updateMany({ where: { id, version: expected! }, data: { ...data, version: { increment: 1 } } });
    const now = await tx.officer.findUnique({ where: { id } });
    if (!now) throw notFound();
    if (changed.count !== 1) throw new ApiError(409, "VERSION_CONFLICT", "The officer has changed. Load it again.");
    officer = now;
  } else officer = await tx.officer.create({ data: { id: uuid(), tenantId: tenant.id, ...data, createdAt: app.now() } });
  await audit(app, tx, { tenantId: tenant.id, actor, action: "officer.save", targetType: "officer", targetId: publicId("off", officer.id), data: { version: officer.version, definition: d } as unknown as Prisma.InputJsonObject });
  return view(officer);
}

/** Who takes a call. Null: the officer that the server is set up with, without a name. */
export async function officerFor(tx: Tx, language: string, workflow: string): Promise<Officer | null> {
  const active = await tx.officer.findMany({ where: { active: true }, orderBy: [{ position: "asc" }, { createdAt: "asc" }] });
  return active.find((o) => language in (o.voices as object) && (!o.workflows.length || o.workflows.includes(workflow))) ?? null;
}
