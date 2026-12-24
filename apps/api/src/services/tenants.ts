import { createPublicKey } from "node:crypto";
import { asPlatform, type App, type Prisma } from "../core/app.js";
import { TenantCipher, uuid } from "../core/crypto.js";
import { STANDARD_WORKFLOW } from "../domain/workflow.js";
import type { Tenant } from "../gen/client.js";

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
    const workflowId = uuid();
    await tx.workflow.create({ data: { id: workflowId, tenantId: id, key: "standard_identity_verification" } });
    await tx.workflowVersion.create({ data: { id: uuid(), tenantId: id, workflowId, version: 1, definition: STANDARD_WORKFLOW as unknown as Prisma.InputJsonObject } });
    return tenant;
  });
}

/** Taking "voice" away also ends the offer for cases that are open already; they continue on the screen. */
export async function setCallModes(app: App, slug: string, modes: string[]): Promise<void> {
  if (modes.some((m) => !["guided", "voice"].includes(m)) || !modes.includes("guided")) throw new Error("modes: guided, or guided,voice");
  await asPlatform(app, (tx) => tx.tenant.update({ where: { slug }, data: { callModes: [...new Set(modes)] } }));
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
