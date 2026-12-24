import { createPublicKey } from "node:crypto";
import { asPlatform, type App, type Prisma } from "../core/app.js";
import { TenantCipher, uuid } from "../core/crypto.js";
import { STANDARD_WORKFLOW } from "../domain/workflow.js";
import type { CallSettings, RecordingSettings, Tenant } from "../gen/client.js";

export interface NewTenant {
  slug: string;
  name: string;
  loginUrl: string;
  supportUrl: string;
  returnOrigins: string[];
}

/** Tenants are added by the operator only. There is no public registration. */
export function createTenant(app: App, input: NewTenant): Promise<Tenant> {
  if (!/^[a-z][a-z0-9-]{1,40}$/.test(input.slug)) throw new Error("slug: lower-case letters, digits and dashes");
  const id = uuid();
  return asPlatform(app, async (tx) => {
    const tenant = await tx.tenant.create({
      data: {
        id, slug: input.slug, name: input.name, loginUrl: new URL(input.loginUrl).href, supportUrl: new URL(input.supportUrl).href,
        returnOrigins: input.returnOrigins.map((o) => new URL(o).origin), dataKeyWrapped: new Uint8Array(TenantCipher.wrapNew(app.config.masterKey, id)),
      },
    });
    await tx.callSettings.create({ data: { tenantId: id } });
    await tx.recordingSettings.create({ data: { tenantId: id } });
    await tx.declarationSettings.create({ data: { tenantId: id } });
    await tx.speechSettings.create({ data: { tenantId: id } });
    const workflowId = uuid();
    await tx.workflow.create({ data: { id: workflowId, tenantId: id, key: "standard_identity_verification" } });
    await tx.workflowVersion.create({ data: { id: uuid(), tenantId: id, workflowId, version: 1, definition: STANDARD_WORKFLOW as unknown as Prisma.InputJsonObject } });
    return tenant;
  });
}

const CALL_MODES = ["guided", "voice", "video", "hybrid"];
export type CallSettingsInput = Partial<Omit<CallSettings, "tenantId">>;

/** Taking a mode away also ends the offer for cases that are open already; they continue on the screen. */
export async function setCallSettings(app: App, slug: string, input: CallSettingsInput): Promise<CallSettings> {
  if (input.modes && (input.modes.some((m) => !CALL_MODES.includes(m)) || !input.modes.includes("guided"))) throw new Error(`modes: guided, and any of ${CALL_MODES.slice(1).join(", ")}`);
  // The database has the same limits. Here they get a readable message.
  for (const [name, min, max] of [["weakNetworkSeconds", 3, 60], ["callMinutes", 1, 20], ["videoMinutes", 1, 20]] as const) {
    const value = input[name];
    if (value !== undefined && !(Number.isInteger(value) && value >= min && value <= max)) throw new Error(`${name}: a whole number from ${min} to ${max}`);
  }
  return asPlatform(app, async (tx) => {
    const { id } = await tx.tenant.findUniqueOrThrow({ where: { slug } });
    return tx.callSettings.update({ where: { tenantId: id }, data: { ...input, ...(input.modes ? { modes: [...new Set(input.modes)] } : {}) } });
  });
}

export type RecordingSettingsInput = Partial<Omit<RecordingSettings, "tenantId">>;

/** Holds for calls that start from now on. A recording keeps what its user agreed to. */
export async function setRecordingSettings(app: App, slug: string, input: RecordingSettingsInput): Promise<RecordingSettings> {
  if (input.mode && !["off", "audio", "video"].includes(input.mode)) throw new Error("mode: off, audio or video");
  if (input.quality && !["standard", "low"].includes(input.quality)) throw new Error("quality: standard or low");
  const days = input.retentionDays;
  if (days !== undefined && !(Number.isInteger(days) && days >= 1 && days <= 3650)) throw new Error("retentionDays: a whole number from 1 to 3650");
  return asPlatform(app, async (tx) => {
    const { id } = await tx.tenant.findUniqueOrThrow({ where: { slug } });
    const next = { ...(await tx.recordingSettings.findUniqueOrThrow({ where: { tenantId: id } })), ...input };
    if (next.mode === "off" && (input.required || input.transcript)) throw new Error("With --mode off nothing can be required or written down");
    return tx.recordingSettings.update({ where: { tenantId: id }, data: next.mode === "off" ? { ...next, required: false, transcript: false } : next });
  });
}

export async function addTenantKey(app: App, slug: string, keyId: string, publicKeyPem: string): Promise<void> {
  if (!/^[\w-]{1,64}$/.test(keyId)) throw new Error("key id: letters, digits, _ and -");
  const key = createPublicKey(publicKeyPem);
  if (key.asymmetricKeyType !== "ed25519") throw new Error("The key must be Ed25519");
  await asPlatform(app, async (tx) => {
    const tenant = await tx.tenant.findUniqueOrThrow({ where: { slug } });
    if ((await tx.tenantKey.count({ where: { tenantId: tenant.id, revokedAt: null } })) >= 3) throw new Error("Three keys are active already. Revoke one first.");
    await tx.tenantKey.create({ data: { keyId, tenantId: tenant.id, publicKey: key.export({ type: "spki", format: "pem" }) as string } });
  });
}

export async function revokeTenantKey(app: App, keyId: string): Promise<void> {
  await asPlatform(app, (tx) => tx.tenantKey.update({ where: { keyId }, data: { revokedAt: app.now() } }));
}

export async function addWebhook(app: App, slug: string, url: string): Promise<void> {
  if (new URL(url).protocol !== "https:") throw new Error("The webhook address must be https");
  await asPlatform(app, async (tx) => {
    const tenant = await tx.tenant.findUniqueOrThrow({ where: { slug } });
    await tx.webhookEndpoint.create({ data: { id: uuid(), tenantId: tenant.id, url } });
  });
}
