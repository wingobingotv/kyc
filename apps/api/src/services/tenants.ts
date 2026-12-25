import { createPublicKey } from "node:crypto";
import { asPlatform, forTenant, type App, type Prisma } from "../core/app.js";
import { TenantCipher, uuid } from "../core/crypto.js";
import { STANDARD_WORKFLOW } from "../domain/workflow.js";
import type { CallSettings, RecordingSettings, Tenant } from "../gen/client.js";
import type { Actor } from "./records.js";
import { saveCallSettings, saveRecordingSettings, type CallSettingsInput, type RecordingSettingsInput } from "./settings.js";

const OPERATOR: Actor = { type: "platform", id: "cli" };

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
    await tx.providerSettings.create({ data: { tenantId: id } });
    await tx.costSettings.create({ data: { tenantId: id } });
    await tx.reportSettings.create({ data: { tenantId: id } });
    const workflowId = uuid();
    await tx.workflow.create({ data: { id: workflowId, tenantId: id, key: "standard_identity_verification" } });
    await tx.workflowVersion.create({ data: { id: uuid(), tenantId: id, workflowId, version: 1, definition: STANDARD_WORKFLOW as unknown as Prisma.InputJsonObject } });
    return tenant;
  });
}

/** The operator's way to the same settings that a platform's administrator has on a page. */
export const setCallSettings = async (app: App, slug: string, input: CallSettingsInput): Promise<CallSettings> => {
  const tenant = await asPlatform(app, (tx) => tx.tenant.findUniqueOrThrow({ where: { slug } }));
  return forTenant(app, tenant.id, (tx) => saveCallSettings(app, tx, tenant, input, OPERATOR));
};
export const setRecordingSettings = async (app: App, slug: string, input: RecordingSettingsInput): Promise<RecordingSettings> => {
  const tenant = await asPlatform(app, (tx) => tx.tenant.findUniqueOrThrow({ where: { slug } }));
  return forTenant(app, tenant.id, (tx) => saveRecordingSettings(app, tx, tenant, input, OPERATOR));
};

/** `review`: the key may also speak for administrators of the platform's own panel, who then review cases there. */
export async function addTenantKey(app: App, slug: string, keyId: string, publicKeyPem: string, review = false): Promise<void> {
  if (!/^[\w-]{1,64}$/.test(keyId)) throw new Error("key id: letters, digits, _ and -");
  const key = createPublicKey(publicKeyPem);
  if (key.asymmetricKeyType !== "ed25519") throw new Error("The key must be Ed25519");
  await asPlatform(app, async (tx) => {
    const tenant = await tx.tenant.findUniqueOrThrow({ where: { slug } });
    if ((await tx.tenantKey.count({ where: { tenantId: tenant.id, revokedAt: null } })) >= 3) throw new Error("Three keys are active already. Revoke one first.");
    await tx.tenantKey.create({ data: { keyId, tenantId: tenant.id, publicKey: key.export({ type: "spki", format: "pem" }) as string, reviewAccess: review } });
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
