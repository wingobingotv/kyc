"use client";
import type { ReactNode } from "react";
import { Button, Field, Input, Select } from "@kyc/ui/parts";
import { useI18n } from "@/i18n";
import { STATUSES, type CaseFilter } from "./caseFilter";
import { useLoad } from "./load";

export interface FilterOptions { reviewers: { id: string; name: string; role: string }[]; workflows: string[]; reasons: string[]; countries: string[] }

export function CaseFilters({ value, onChange, status }: { value: CaseFilter; onChange: (next: CaseFilter) => void; status: boolean }): ReactNode {
  const { t, code } = useI18n();
  const { data } = useLoad<FilterOptions>("/admin/case-filters");
  const set = (name: keyof CaseFilter, to: string): void => onChange({ ...value, [name]: to || undefined });
  const list = (name: keyof CaseFilter, label: string, options: [string, string][]): ReactNode => (
    <Field label={label}>{(p) => (
      <Select {...p} value={value[name] ?? ""} onChange={(e) => set(name, e.target.value)}>
        <option value="">{t("status.all")}</option>
        {options.map(([v, text]) => <option key={v} value={v}>{text}</option>)}
      </Select>
    )}</Field>
  );
  const more = Object.keys(value).filter((k) => value[k as keyof CaseFilter] && k !== "status" && k !== "help").length;
  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap items-end gap-x-6 gap-y-3">
        {status ? <div className="w-60">{list("status", t("status"), STATUSES.map((s) => [s, code("status", s)]))}</div> : null}
        <label className="flex min-h-12 cursor-pointer items-center gap-2">
          <input type="checkbox" checked={value.help === "true"} onChange={(e) => onChange({ ...value, help: e.target.checked ? "true" : undefined, ...(e.target.checked ? { status: undefined } : {}) })} className="size-5 accent-[var(--main)]" />
          {t("cases.help")}
        </label>
      </div>
      <details open={more > 0} className="rounded-2xl border border-line bg-card px-4 py-3">
        <summary className="cursor-pointer font-semibold">{t("filter.more")}</summary>
        <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4 *:min-w-0">
          <Field label={t("filter.from")}>{(p) => <Input {...p} type="date" value={value.from ?? ""} onChange={(e) => set("from", e.target.value)} />}</Field>
          <Field label={t("filter.to")}>{(p) => <Input {...p} type="date" value={value.to ?? ""} onChange={(e) => set("to", e.target.value)} />}</Field>
          {list("reviewer", t("case.reviewer"), [["me", t("filter.mine")], ["none", t("filter.nobody")], ...(data?.reviewers ?? []).map((r): [string, string] => [r.id, r.name])])}
          {list("priority", t("request.priority"), ["HIGH", "NORMAL", "LOW"].map((p) => [p, code("priority", p)]))}
          {list("reason", t("case.reason"), (data?.reasons ?? []).map((r) => [r, code("reason", r)]))}
          {list("country", t("filter.country"), (data?.countries ?? []).map((c) => [c, c]))}
          {list("workflow", t("case.workflow"), (data?.workflows ?? []).map((w) => [w, code("workflow", w)]))}
          {list("call_mode", t("request.mode"), ["guided", "chat", "voice", "video", "hybrid"].map((m) => [m, code("mode", m)]))}
          {list("escalated", t("case.escalated"), [["true", t("yes")], ["false", t("no")]])}
        </div>
        {more ? <Button kind="plain" small className="mt-3" onClick={() => onChange({ status: value.status, help: value.help })}>{t("filter.clear")}</Button> : null}
      </details>
    </div>
  );
}
