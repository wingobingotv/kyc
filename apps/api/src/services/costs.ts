import { asPlatform, forTenant, publicId, type App, type Tx } from "../core/app.js";
import { uuid } from "../core/crypto.js";
import type { CostSettings, Price, Tenant } from "../gen/client.js";
import { renderBudgetMail } from "../email/render.js";
import { audit, ENGINE, type Actor } from "./records.js";

/** What is counted, and for how many of it a price is entered: the way the services themselves write their price lists. */
export const PER = { LLM_INPUT_TOKENS: 1_000_000, LLM_CACHED_TOKENS: 1_000_000, LLM_OUTPUT_TOKENS: 1_000_000, TTS_CHARACTERS: 1000, STT_SECONDS: 3600, FACE_SECONDS: 60 } as const;
export type Unit = keyof typeof PER;
export const PRICED = ["google", "openai", "azure", "elevenlabs", "liveavatar"] as const;
export interface PriceInput { provider: string; model: string | null; unit: Unit; price: number; valid_from: Date }
export interface CostInput { currency: string; monthly_budget: number | null; monthly_fixed: number | null }

const dayOf = (at: Date): string => at.toISOString().slice(0, 10);
const round = (n: number): number => Math.round(n * 10_000) / 10_000;

interface Used { caseId: string; day: string; provider: string; model: string; unit: Unit; amount: number }
/** Everything that a service bills by use. A face is counted by the call itself, so that it is right even when the officer has died. */
async function usedIn(tx: Tx, where: { from?: Date; to?: Date; caseId?: string }): Promise<Used[]> {
  const during = { ...(where.caseId ? { caseId: where.caseId } : {}), ...(where.from || where.to ? { createdAt: { ...(where.from ? { gte: where.from } : {}), ...(where.to ? { lt: where.to } : {}) } } : {}) };
  const [records, faces] = [await tx.usageRecord.findMany({ where: during }), await tx.call.findMany({ where: { ...during, faceSeconds: { gt: 0 } }, select: { caseId: true, createdAt: true, faceSeconds: true } })];
  return [
    ...records.map((r) => ({ caseId: r.caseId, day: dayOf(r.createdAt), provider: r.provider, model: r.model, unit: r.unit as Unit, amount: r.amount })),
    ...faces.map((f) => ({ caseId: f.caseId, day: dayOf(f.createdAt), provider: "liveavatar", model: "standard", unit: "FACE_SECONDS" as const, amount: f.faceSeconds })),
  ];
}

/** The price of the day: one for exactly this model before one for all models. Null: nobody has entered one, and that is what the page says. */
export function costOf(u: Pick<Used, "day" | "provider" | "model" | "unit" | "amount">, prices: Pick<Price, "provider" | "model" | "unit" | "price" | "validFrom">[]): number | null {
  const fitting = prices.filter((p) => p.provider === u.provider && p.unit === u.unit && (p.model === u.model || p.model === "") && dayOf(p.validFrom) <= u.day);
  const [best] = fitting.toSorted((a, b) => Number(b.model !== "") - Number(a.model !== "") || b.validFrom.getTime() - a.validFrom.getTime());
  return best ? (u.amount / PER[u.unit]) * best.price : null;
}

interface Total { cost: number; missing: boolean }
function total(used: Used[], prices: Price[]): Total {
  const costs = used.map((u) => costOf(u, prices));
  return { cost: round(costs.reduce<number>((sum, c) => sum + (c ?? 0), 0)), missing: costs.includes(null) };
}
function grouped(used: Used[], key: (u: Used) => string): Map<string, Used[]> {
  const out = new Map<string, Used[]>();
  for (const u of used) {
    const group = out.get(key(u));
    if (group) group.push(u);
    else out.set(key(u), [u]);
  }
  return out;
}
const lines = (used: Used[], prices: Price[]): object[] => [...grouped(used, (u) => `${u.provider}\n${u.model}\n${u.unit}`).values()].map((g) => {
  const { cost, missing } = total(g, prices);
  // With a price for only some of the days the sum would look complete, and is not.
  return { provider: g[0]!.provider, model: g[0]!.model, unit: g[0]!.unit, amount: round(g.reduce((sum, u) => sum + u.amount, 0)), cost: missing ? null : cost };
});

const settingsOf = (tx: Tx, tenantId: string): Promise<CostSettings> => tx.costSettings.findUniqueOrThrow({ where: { tenantId } });
const monthOf = (now: Date): { from: Date; to: Date; name: string } => ({ from: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)), to: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1)), name: now.toISOString().slice(0, 7) });

async function thisMonth(app: App, tx: Tx, settings: CostSettings, prices: Price[]): Promise<Total> {
  const { cost, missing } = total(await usedIn(tx, monthOf(app.now())), prices);
  return { cost: round(cost + (settings.monthlyFixed ?? 0)), missing };
}

/** Days are those of UTC, like the bills of the services. */
export async function costs(app: App, tx: Tx, tenant: Tenant, from: Date, to: Date): Promise<object> {
  const [settings, prices, used] = [await settingsOf(tx, tenant.id), await tx.price.findMany(), await usedIn(tx, { from, to })];
  const cases = grouped(used, (u) => u.caseId);
  const all = total(used, prices);
  const month = await thisMonth(app, tx, settings, prices);
  return {
    currency: settings.currency, monthly_budget: settings.monthlyBudget, monthly_fixed: settings.monthlyFixed, month: { name: monthOf(app.now()).name, ...month },
    total: all, cases: cases.size, per_case: cases.size && !all.missing ? round(all.cost / cases.size) : null,
    lines: lines(used, prices),
    days: [...grouped(used, (u) => u.day)].toSorted(([a], [b]) => (a < b ? 1 : -1)).map(([day, u]) => ({ day, ...total(u, prices) })),
    most: [...cases].map(([id, u]) => ({ case_id: publicId("case", id), ...total(u, prices) })).toSorted((a, b) => b.cost - a.cost).slice(0, 10),
  };
}

export async function caseCosts(tx: Tx, tenant: Tenant, caseId: string): Promise<object> {
  const [settings, prices, used] = [await settingsOf(tx, tenant.id), await tx.price.findMany(), await usedIn(tx, { caseId })];
  return { currency: settings.currency, total: total(used, prices), lines: lines(used, prices) };
}

export async function saveCostSettings(app: App, tx: Tx, tenant: Tenant, i: CostInput, actor: Actor): Promise<void> {
  // A new budget may warn again in the same month.
  await tx.costSettings.update({ where: { tenantId: tenant.id }, data: { currency: i.currency, monthlyBudget: i.monthly_budget, monthlyFixed: i.monthly_fixed, warnedMonth: null, warnedPercent: 0 } });
  await audit(app, tx, { tenantId: tenant.id, actor, action: "settings.costs", targetType: "tenant", targetId: tenant.slug, data: { ...i } });
}

export async function listPrices(tx: Tx): Promise<object[]> {
  return (await tx.price.findMany({ orderBy: [{ provider: "asc" }, { model: "asc" }, { unit: "asc" }, { validFrom: "desc" }] })).map((p) => ({ provider: p.provider, model: p.model || null, unit: p.unit, price: p.price, per: PER[p.unit as Unit], valid_from: dayOf(p.validFrom) }));
}

/** The same service, model, unit and day again corrects that price. An older price stays: it belongs to what was used then. */
export async function savePrice(app: App, tx: Tx, tenant: Tenant, i: PriceInput, actor: Actor): Promise<void> {
  const key = { tenantId: tenant.id, provider: i.provider, model: i.model ?? "", unit: i.unit, validFrom: new Date(dayOf(i.valid_from)) };
  await tx.price.upsert({ where: { tenantId_provider_model_unit_validFrom: key }, create: { id: uuid(), ...key, price: i.price }, update: { price: i.price } });
  await audit(app, tx, { tenantId: tenant.id, actor, action: "price.save", targetType: "price", targetId: `${i.provider}:${i.unit}`, data: { ...i, valid_from: dayOf(i.valid_from) } });
}

const WARN_AT = [100, 80];

/** Tells the administrators, once for each level and month. It never stops a call or a check: that is what the owner decided. */
export async function watchBudgets(app: App): Promise<void> {
  const platforms = await asPlatform(app, (tx) => tx.costSettings.findMany({ where: { monthlyBudget: { not: null } }, include: { tenant: true } }));
  for (const { tenant } of platforms) {
    const warn = await forTenant(app, tenant.id, async (tx) => {
      await tx.$queryRaw`select tenant_id from cost_settings where tenant_id = ${tenant.id}::uuid for update`;
      const s = await settingsOf(tx, tenant.id);
      const { cost, missing } = await thisMonth(app, tx, s, await tx.price.findMany());
      const { name } = monthOf(app.now());
      const percent = s.monthlyBudget ? WARN_AT.find((p) => cost >= s.monthlyBudget! * p / 100) : undefined;
      if (!percent || (s.warnedMonth === name && s.warnedPercent >= percent)) return null;
      await tx.costSettings.update({ where: { tenantId: tenant.id }, data: { warnedMonth: name, warnedPercent: percent } });
      await audit(app, tx, { tenantId: tenant.id, actor: ENGINE, action: "budget.reached", targetType: "tenant", targetId: tenant.slug, data: { month: name, percent, cost, budget: s.monthlyBudget, currency: s.currency, missing } });
      const to = await tx.admin.findMany({ where: { role: "TENANT_ADMIN", disabledAt: null }, select: { email: true } });
      return { to: to.flatMap((a) => (a.email ? [a.email] : [])), values: { platform: tenant.name, percent, cost, budget: s.monthlyBudget!, currency: s.currency, link: `${app.config.adminOrigin}/costs` } };
    });
    // After the transaction, and only once: the page keeps showing it, so a lost message is no loss.
    if (warn && app.mailer.configured) {
      for (const to of warn.to) await app.mailer.send(renderBudgetMail(to, warn.values)).catch(() => app.log.warn({ tenant: tenant.id }, "budget mail not sent"));
    }
  }
}
