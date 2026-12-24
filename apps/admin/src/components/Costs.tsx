"use client";
import Link from "next/link";
import { useState, type FormEvent, type ReactNode } from "react";
import { useAction, useApi } from "@kyc/ui/api";
import { Button, DataTable, Dialog, Field, Input, Notice, Select, Title } from "@kyc/ui/parts";
import { useI18n } from "@/i18n";
import { FORM } from "./forms";
import { Code, Failure, useLoad } from "./load";
import { useMe, usePageTitle } from "./Shell";

interface Total { cost: number; missing: boolean }
export interface UsageLine { provider: string; model: string; unit: string; amount: number; cost: number | null }
export interface CostData {
  currency: string;
  monthly_budget: number | null;
  monthly_fixed: number | null;
  month: Total & { name: string };
  total: Total;
  cases: number;
  per_case: number | null;
  lines: UsageLine[];
  days: (Total & { day: string })[];
  most: (Total & { case_id: string })[];
}
export interface PriceItem { provider: string; model: string | null; unit: string; price: number; per: number; valid_from: string }
const UNITS: Record<string, readonly string[]> = {
  google: ["LLM_INPUT_TOKENS", "LLM_CACHED_TOKENS", "LLM_OUTPUT_TOKENS"], openai: ["LLM_INPUT_TOKENS", "LLM_CACHED_TOKENS", "LLM_OUTPUT_TOKENS"],
  azure: ["TTS_CHARACTERS", "STT_SECONDS"], elevenlabs: ["TTS_CHARACTERS", "STT_SECONDS"], liveavatar: ["FACE_SECONDS"],
};

/** Small sums matter here: a sentence costs less than a cent. */
function useMoney(currency: string): (total: number, missing?: boolean) => string {
  const { t, language } = useI18n();
  const format = new Intl.NumberFormat(language === "fa" ? "fa-IR" : language, { style: "currency", currency, maximumFractionDigits: 4, minimumFractionDigits: 2 });
  // Without all prices the sum is only the part that is known.
  return (total, missing = false) => (missing ? t("costs.atLeast", { sum: format.format(total) }) : format.format(total));
}

export function UsageTable({ lines, currency }: { lines: UsageLine[]; currency: string }): ReactNode {
  const { t, code, number } = useI18n();
  const money = useMoney(currency);
  return (
    <DataTable
      caption={t("costs.used")} rows={lines} rowKey={(l) => `${l.provider}-${l.model}-${l.unit}`} empty={t("costs.none")}
      columns={[
        { key: "service", header: t("service"), nowrap: true, cell: (l) => code("service", l.provider) },
        { key: "model", header: t("costs.model"), cell: (l) => <Code>{l.model}</Code> },
        { key: "unit", header: t("costs.unit"), cell: (l) => code("unit", l.unit) },
        { key: "amount", header: t("costs.amount"), align: "end", nowrap: true, cell: (l) => number(Math.round(l.amount)) },
        { key: "cost", header: t("costs.cost"), align: "end", nowrap: true, cell: (l) => (l.cost === null ? <span className="font-semibold text-warn">{t("costs.noPrice")}</span> : money(l.cost)) },
      ]}
    />
  );
}

/** What one case has used. */
export function CaseCosts({ caseId }: { caseId: string }): ReactNode {
  const { t } = useI18n();
  const { data, failure, reload } = useLoad<{ currency: string; total: Total; lines: UsageLine[] }>(`/admin/cases/${caseId}/costs`);
  if (!data) return failure ? <Failure failure={failure} retry={reload} /> : <p role="status" className="text-soft">{t("loading")}</p>;
  return <><p>{t("costs.total")}: <strong><Sum {...data.total} currency={data.currency} /></strong></p><UsageTable lines={data.lines} currency={data.currency} /></>;
}
function Sum({ cost, missing, currency }: Total & { currency: string }): ReactNode {
  return useMoney(currency)(cost, missing);
}

/** Months of UTC, as in the bills. */
const monthNow = (): string => new Date().toISOString().slice(0, 7);
function rangeOf(month: string): string {
  const [y, m] = month.split("-").map(Number) as [number, number];
  return new URLSearchParams({ from: new Date(Date.UTC(y, m - 1, 1)).toISOString(), to: new Date(Date.UTC(y, m, 1)).toISOString() }).toString();
}

export function Costs(): ReactNode {
  const { t } = useI18n();
  const { may } = useMe();
  usePageTitle(t("costs.title"));
  return may.settings ? <Page /> : <Notice tone="warn">{t("error.FORBIDDEN")}</Notice>;
}
function Page(): ReactNode {
  const { t } = useI18n();
  const [month, setMonth] = useState(monthNow);
  const { data, failure, reload } = useLoad<CostData>(`/admin/costs?${rangeOf(month)}`);
  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="max-w-3xl"><Title>{t("costs.title")}</Title><p className="text-soft">{t("costs.text")}</p></div>
        <Field label={t("costs.month")}>{(p) => <Input {...p} type="month" required max={monthNow()} value={month} onChange={(e) => { if (/^\d{4}-\d{2}$/.test(e.target.value)) setMonth(e.target.value); }} className="max-w-60" />}</Field>
      </div>
      <Failure failure={failure} retry={reload} />
      {data ? <Figures data={data} /> : failure ? null : <p role="status" className="text-soft">{t("loading")}</p>}
      <Prices onChange={reload} />
      {data ? <Budget key={`${data.currency}-${data.monthly_budget}-${data.monthly_fixed}`} data={data} onSaved={reload} /> : null}
    </>
  );
}

function Figures({ data }: { data: CostData }): ReactNode {
  const { t, number, date } = useI18n();
  const money = useMoney(data.currency);
  const percent = data.monthly_budget ? Math.round((100 * data.month.cost) / data.monthly_budget) : null;
  const figure = (label: string, value: string, detail?: string, warn = false): ReactNode => (
    <div className="rounded-2xl border border-line bg-card p-4"><dt className="text-sm text-soft">{label}</dt><dd className={`text-2xl font-bold ${warn ? "text-warn" : ""}`}>{value}</dd>{detail ? <dd className="text-sm text-soft">{detail}</dd> : null}</div>
  );
  return (
    <>
      {data.total.missing || data.month.missing ? <Notice tone="warn">{t("costs.missing")}</Notice> : null}
      {percent !== null && percent >= 80 ? <Notice tone={percent >= 100 ? "bad" : "warn"}>{t("costs.budgetReached", { percent: number(percent) })}</Notice> : null}
      <dl className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4 *:min-w-0">
        {figure(t("costs.inMonth"), money(data.total.cost, data.total.missing), t("costs.inMonth.detail"))}
        {figure(t("costs.cases"), number(data.cases))}
        {figure(t("costs.perCase"), data.per_case === null ? "–" : money(data.per_case))}
        {figure(t("costs.now"), money(data.month.cost, data.month.missing), data.monthly_budget ? t("costs.ofBudget", { percent: number(percent!), budget: money(data.monthly_budget) }) : t("costs.noBudget"), percent !== null && percent >= 80)}
      </dl>
      <section className={FORM}><h2 className="text-lg font-bold">{t("costs.used")}</h2><UsageTable lines={data.lines} currency={data.currency} /></section>
      <div className="grid gap-5 xl:grid-cols-2 *:min-w-0">
        <section className={`${FORM} content-start`}>
          <h2 className="text-lg font-bold">{t("costs.days")}</h2>
          <DataTable caption={t("costs.days")} rows={data.days} rowKey={(d) => d.day} empty={t("costs.none")} columns={[
            { key: "day", header: t("costs.day"), nowrap: true, cell: (d) => date(`${d.day}T12:00:00Z`) },
            { key: "cost", header: t("costs.cost"), align: "end", nowrap: true, cell: (d) => money(d.cost, d.missing) },
          ]} />
        </section>
        <section className={`${FORM} content-start`}>
          <h2 className="text-lg font-bold">{t("costs.most")}</h2>
          <DataTable caption={t("costs.most")} rows={data.most} rowKey={(c) => c.case_id} empty={t("costs.none")} columns={[
            { key: "case", header: t("costs.case"), cell: (c) => <Link href={`/cases/${c.case_id}`} className="text-main underline underline-offset-4"><Code>{c.case_id}</Code></Link> },
            { key: "cost", header: t("costs.cost"), align: "end", nowrap: true, cell: (c) => money(c.cost, c.missing) },
          ]} />
        </section>
      </div>
    </>
  );
}

function Prices({ onChange }: { onChange: () => void }): ReactNode {
  const { t, code, date, language } = useI18n();
  const { data, failure, reload } = useLoad<PriceItem[]>("/admin/prices");
  const [open, setOpen] = useState(false);
  const plain = new Intl.NumberFormat(language === "fa" ? "fa-IR" : language, { maximumFractionDigits: 6 });
  return (
    <section className={FORM}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-bold">{t("prices.title")}</h2>
        <Button kind="plain" onClick={() => setOpen(true)}>{t("prices.add")}</Button>
      </div>
      <p className="text-soft">{t("prices.text")}</p>
      <Failure failure={failure} retry={reload} />
      {data ? (
        <DataTable
          caption={t("prices.title")} rows={data} rowKey={(p) => `${p.provider}-${p.model}-${p.unit}-${p.valid_from}`} empty={t("prices.empty")}
          columns={[
            { key: "service", header: t("service"), nowrap: true, cell: (p) => code("service", p.provider) },
            { key: "model", header: t("costs.model"), cell: (p) => (p.model ? <Code>{p.model}</Code> : t("prices.allModels")) },
            { key: "unit", header: t("costs.unit"), cell: (p) => code("unit", p.unit) },
            { key: "price", header: t("prices.price"), align: "end", nowrap: true, cell: (p) => plain.format(p.price) },
            { key: "per", header: t("prices.per"), nowrap: true, cell: (p) => code("per", p.unit) },
            { key: "from", header: t("prices.from"), nowrap: true, cell: (p) => date(`${p.valid_from}T12:00:00Z`) },
          ]}
        />
      ) : null}
      {open ? <Dialog title={t("prices.add")} close={t("close")} onClose={() => setOpen(false)}><PriceForm onSaved={() => { setOpen(false); reload(); onChange(); }} /></Dialog> : null}
    </section>
  );
}

function PriceForm({ onSaved }: { onSaved: () => void }): ReactNode {
  const { t, code } = useI18n();
  const api = useApi();
  const { busy, failure, run } = useAction();
  const [form, setForm] = useState({ provider: "google", model: "", unit: UNITS.google![0]!, price: "", from: `${monthNow()}-01` });
  const change = (part: Partial<typeof form>): void => setForm((f) => ({ ...f, ...part }));
  const submit = (e: FormEvent): void => {
    e.preventDefault();
    run(async () => {
      await api.post("/admin/prices", { provider: form.provider, model: form.model.trim() || null, unit: form.unit, price: Number(form.price), valid_from: form.from });
      onSaved();
    });
  };
  return (
    <form onSubmit={submit} className="grid gap-4">
      <Field label={t("service")}>{(p) => <Select {...p} value={form.provider} onChange={(e) => change({ provider: e.target.value, unit: UNITS[e.target.value]![0]! })}>{Object.keys(UNITS).map((name) => <option key={name} value={name}>{code("service", name)}</option>)}</Select>}</Field>
      <Field label={t("costs.unit")}>{(p) => <Select {...p} value={form.unit} onChange={(e) => change({ unit: e.target.value })}>{UNITS[form.provider]!.map((u) => <option key={u} value={u}>{code("unit", u)}</option>)}</Select>}</Field>
      <Field label={t("costs.model")} hint={t("prices.model.hint")}>{(p) => <Input {...p} dir="ltr" maxLength={120} value={form.model} onChange={(e) => change({ model: e.target.value })} />}</Field>
      <Field label={`${t("prices.price")} (${code("per", form.unit)})`}>{(p) => <Input {...p} type="number" required min={0} step="any" value={form.price} onChange={(e) => change({ price: e.target.value })} />}</Field>
      <Field label={t("prices.from")} hint={t("prices.from.hint")}>{(p) => <Input {...p} type="date" required value={form.from} onChange={(e) => change({ from: e.target.value })} />}</Field>
      <Failure failure={failure} />
      <Button type="submit" busy={busy} className="justify-self-start">{t("settings.save")}</Button>
    </form>
  );
}

function Budget({ data, onSaved }: { data: CostData; onSaved: () => void }): ReactNode {
  const { t } = useI18n();
  const api = useApi();
  const { busy, failure, run } = useAction();
  const [form, setForm] = useState({ currency: data.currency, budget: data.monthly_budget?.toString() ?? "", fixed: data.monthly_fixed?.toString() ?? "" });
  const amount = (label: string, hint: string, key: "budget" | "fixed"): ReactNode => <Field label={label} hint={hint}>{(p) => <Input {...p} type="number" min={key === "budget" ? 0.01 : 0} step="0.01" value={form[key]} onChange={(e) => setForm({ ...form, [key]: e.target.value })} />}</Field>;
  const submit = (e: FormEvent): void => {
    e.preventDefault();
    run(async () => {
      await api.post("/admin/costs/settings", { currency: form.currency, monthly_budget: form.budget ? Number(form.budget) : null, monthly_fixed: form.fixed ? Number(form.fixed) : null });
      onSaved();
    });
  };
  return (
    <form onSubmit={submit} className={FORM}>
      <h2 className="text-lg font-bold">{t("budget.title")}</h2>
      <p className="text-soft">{t("budget.text")}</p>
      <div className="grid gap-4 sm:grid-cols-3 *:min-w-0">
        <Field label={t("budget.currency")} hint={t("budget.currency.hint")}>{(p) => <Input {...p} dir="ltr" required pattern="[A-Z]{3}" maxLength={3} value={form.currency} onChange={(e) => setForm({ ...form, currency: e.target.value.toUpperCase() })} />}</Field>
        {amount(t("budget.month"), t("budget.month.hint"), "budget")}
        {amount(t("budget.fixed"), t("budget.fixed.hint"), "fixed")}
      </div>
      <Failure failure={failure} />
      <Button type="submit" busy={busy} className="justify-self-start">{t("settings.save")}</Button>
    </form>
  );
}
