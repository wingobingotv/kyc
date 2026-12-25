import { checkProvider, PROVIDERS, type Offers, type Provider } from "../adapters/providers.js";
import { notConfigured, type Engines } from "../adapters/engines.js";
import { ApiError, asPlatform, forTenant, type App, type Prisma, type Tx } from "../core/app.js";
import type { ProviderSettings, Tenant } from "../gen/client.js";
import { audit, type Actor } from "./records.js";

/** One service, and the model to use there. Null: the one that the server is set up with. */
export interface Choice { provider: string; model: string | null }
export interface ProviderInput {
  /** In this order; the next one takes over when one fails. Empty: as the server is set up. */
  language_model: Choice[];
  hearing: Choice[];
  speaking: Choice[];
  /** How long one answer of the language model can get. */
  answer_tokens: number | null;
  /** own: our engine looks at documents, faces and movements first. person: only people do. */
  checks: "own" | "person";
}
export const LANGUAGE_MODELS = ["google", "openai"] as const;
export const SPEECH = ["azure", "elevenlabs"] as const;
/** Checked again after this, and whenever someone asks. */
const CHECK_EVERY_MS = 30 * 60_000;

export const providerSettings = (tx: Tx, tenantId: string): Promise<ProviderSettings> => tx.providerSettings.findUniqueOrThrow({ where: { tenantId } });
export const providerView = (s: ProviderSettings): ProviderInput => ({
  language_model: s.languageModel as unknown as Choice[], hearing: s.hearing as unknown as Choice[], speaking: s.speaking as unknown as Choice[], answer_tokens: s.answerTokens, checks: s.checks as ProviderInput["checks"],
});
export const usesElevenLabs = (s: Pick<ProviderInput, "hearing" | "speaking">): boolean => [...s.hearing, ...s.speaking].some((c) => c.provider === "elevenlabs");

export async function saveProviders(app: App, tx: Tx, tenant: Tenant, input: ProviderInput, actor: Actor): Promise<ProviderInput> {
  if (usesElevenLabs(input) && !(await tx.speechSettings.findUniqueOrThrow({ where: { tenantId: tenant.id } })).elevenLabsPermission) {
    throw new ApiError(400, "VALIDATION_FAILED", "Say under the declaration settings where the permission is filed.", [{ field: "elevenlabs_permission", rule: "any.required" }]);
  }
  const before = providerView(await providerSettings(tx, tenant.id));
  const saved = await tx.providerSettings.update({
    where: { tenantId: tenant.id },
    data: {
      languageModel: input.language_model as unknown as Prisma.InputJsonArray, hearing: input.hearing as unknown as Prisma.InputJsonArray, speaking: input.speaking as unknown as Prisma.InputJsonArray, answerTokens: input.answer_tokens, checks: input.checks,
    },
  });
  await audit(app, tx, { tenantId: tenant.id, actor, action: "settings.providers", targetType: "tenant", targetId: tenant.slug, data: { before, after: input } as unknown as Prisma.InputJsonObject });
  return providerView(saved);
}

/** The engine for one platform. Where people do the checks, every step says that nothing was checked. */
export async function enginesFor(app: App, tenantId: string): Promise<Engines> {
  const { checks } = await forTenant(app, tenantId, (tx) => providerSettings(tx, tenantId));
  return checks === "person" ? notConfigured : app.engines;
}

/** Whether our own engine can look at a live camera picture for this platform. Where people do the checks, it does not. */
export const looksLive = async (app: App, tx: Tx, tenantId: string): Promise<boolean> => app.engines.looks !== null && (await providerSettings(tx, tenantId)).checks !== "person";

// ---- Whether they answer

/** The same for every platform: keys belong to the server. No key is ever part of an answer. */
export async function providerStatus(app: App): Promise<object[]> {
  const rows = await asPlatform(app, (tx) => tx.providerStatus.findMany());
  return PROVIDERS.map((name) => {
    const row = rows.find((r) => r.name === name);
    return { name, configured: row?.configured ?? null, ok: row?.checkedAt && row.configured ? row.code === null : null, code: row?.code ?? null, checked_at: row?.checkedAt?.toISOString() ?? null, checking: Boolean(row && isWaiting(row)), offers: (row?.offers ?? {}) as Offers };
  });
}
const isWaiting = (r: { askedAt: Date | null; checkedAt: Date | null }): boolean => r.askedAt !== null && (r.checkedAt === null || r.askedAt > r.checkedAt);

/** The worker does it, within seconds. */
export async function askForCheck(app: App, tx: Tx, tenant: Tenant, name: Provider, actor: Actor): Promise<void> {
  await tx.providerStatus.upsert({ where: { name }, create: { name, askedAt: app.now() }, update: { askedAt: app.now() } });
  await audit(app, tx, { tenantId: tenant.id, actor, action: "provider.check", targetType: "provider", targetId: name });
}

export async function checkProviders(app: App, send: typeof fetch = fetch): Promise<number> {
  const rows = await asPlatform(app, (tx) => tx.providerStatus.findMany());
  const due = PROVIDERS.filter((name) => {
    const row = rows.find((r) => r.name === name);
    return !row?.checkedAt || isWaiting(row) || app.now().getTime() - row.checkedAt.getTime() >= CHECK_EVERY_MS;
  });
  await Promise.all(due.map(async (name) => {
    // The time before the question, so that a wish that comes in meanwhile is not lost.
    const checkedAt = app.now();
    const { configured, code, offers } = await checkProvider(name, app.config, send);
    if (code) app.log.warn({ provider: name, code }, "provider does not answer");
    // When it fails, the last list stays: the voice that is in use is still there, only not reached.
    const data = { configured, code, checkedAt, ...(code ? {} : { offers: offers as Prisma.InputJsonObject }) };
    await asPlatform(app, (tx) => tx.providerStatus.upsert({ where: { name }, create: { name, ...data }, update: data }));
  }));
  return due.length;
}
