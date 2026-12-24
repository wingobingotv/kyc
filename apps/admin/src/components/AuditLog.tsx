"use client";
import Link from "next/link";
import { useState, type ReactNode } from "react";
import { useAction, useApi } from "@kyc/ui/api";
import { Button, DataTable, Dialog, Field, Input, Notice, Select, Title } from "@kyc/ui/parts";
import { useI18n } from "@/i18n";
import type { Page } from "@/types";
import { Code, Failure, useLoad } from "./load";
import { useMe, usePageTitle } from "./Shell";

export interface AuditItem { seq: number; at: string; actor_type: string; by: string | null; action: string; target_type: string; target: string; case_id: string | null; data: unknown }
interface Check { entries: number; broken_at: number | null }
const EMPTY = { action: "", admin: "", from: "", to: "" };

export function AuditLog(): ReactNode {
  const { t } = useI18n();
  const { may } = useMe();
  usePageTitle(t("auditLog.title"));
  return may.audit ? <Log /> : <Notice tone="warn">{t("error.FORBIDDEN")}</Notice>;
}

function Log(): ReactNode {
  const { t, code, date, number } = useI18n();
  const api = useApi();
  const [filter, setFilter] = useState(EMPTY);
  const [cursors, setCursors] = useState<string[]>([]);
  const [shown, setShown] = useState<AuditItem | null>(null);
  const [check, setCheck] = useState<Check | null>(null);
  const { busy, failure: notChecked, run } = useAction();
  const filters = useLoad<{ actions: string[]; people: { id: string; name: string }[] }>("/admin/audit/filters");
  const day = (value: string, plus: number): string => { const d = new Date(`${value}T00:00:00`); d.setDate(d.getDate() + plus); return d.toISOString(); };
  const query = new URLSearchParams(Object.entries({ action: filter.action, admin: filter.admin, from: filter.from && day(filter.from, 0), to: filter.to && day(filter.to, 1), cursor: cursors.at(-1) ?? "" }).filter(([, v]) => v));
  const { data, failure, reload } = useLoad<Page<AuditItem>>(`/admin/audit?${query}`);
  const change = (part: Partial<typeof EMPTY>): void => { setCursors([]); setFilter((f) => ({ ...f, ...part })); };
  /** Unknown actions are shown by their code, never hidden. */
  const action = (a: string): string => code("action", a);
  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="max-w-3xl"><Title>{t("auditLog.title")}</Title><p className="text-soft">{t("auditLog.text")}</p></div>
        <Button kind="plain" busy={busy} onClick={() => run(async () => setCheck(await api.post<Check>("/admin/audit/check")))}>{t("auditLog.check")}</Button>
      </div>
      <Failure failure={notChecked ?? filters.failure} />
      {check ? <div aria-live="polite"><Notice tone={check.broken_at === null ? "info" : "bad"}>{check.broken_at === null ? t("auditLog.whole", { n: number(check.entries) }) : t("auditLog.broken", { n: number(check.broken_at) })}</Notice></div> : null}
      <div className="grid gap-4 rounded-2xl border border-line bg-card p-5 sm:grid-cols-2 xl:grid-cols-4 *:min-w-0">
        <Field label={t("audit.action")}>{(p) => <Select {...p} value={filter.action} onChange={(e) => change({ action: e.target.value })}><option value="">{t("status.all")}</option>{filters.data?.actions.map((a) => <option key={a} value={a}>{action(a)}</option>)}</Select>}</Field>
        <Field label={t("audit.actor")}>{(p) => <Select {...p} value={filter.admin} onChange={(e) => change({ admin: e.target.value })}><option value="">{t("status.all")}</option>{filters.data?.people.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</Select>}</Field>
        <Field label={t("auditLog.from")}>{(p) => <Input {...p} type="date" value={filter.from} onChange={(e) => change({ from: e.target.value })} />}</Field>
        <Field label={t("auditLog.to")}>{(p) => <Input {...p} type="date" value={filter.to} onChange={(e) => change({ to: e.target.value })} />}</Field>
      </div>
      <Failure failure={failure} retry={reload} />
      {data ? (
        <DataTable
          caption={t("auditLog.title")} rows={data.items} rowKey={(e) => String(e.seq)} empty={t("auditLog.empty")}
          columns={[
            { key: "seq", header: "#", align: "end", cell: (e) => <Code>{e.seq}</Code> },
            { key: "at", header: t("time"), nowrap: true, cell: (e) => date(e.at, true) },
            { key: "by", header: t("audit.actor"), cell: (e) => (e.by ? <bdi>{e.by}</bdi> : code("actor", e.actor_type)) },
            { key: "action", header: t("audit.action"), cell: (e) => action(e.action) },
            { key: "target", header: t("auditLog.target"), cell: (e) => (e.case_id ? <Link href={`/cases/${e.case_id}`} className="text-main underline underline-offset-4"><Code>{e.case_id}</Code></Link> : <Code>{e.target}</Code>) },
            { key: "do", header: t("actions"), headerHidden: true, align: "end", nowrap: true, cell: (e) => <Button kind="plain" small aria-label={`${t("auditLog.details")}: ${e.seq}`} onClick={() => setShown(e)}>{t("auditLog.details")}</Button> },
          ]}
        />
      ) : failure ? null : <p role="status" className="text-soft">{t("loading")}</p>}
      <div className="flex gap-3">
        {cursors.length ? <Button kind="plain" onClick={() => setCursors((c) => c.slice(0, -1))}>{t("auditLog.newer")}</Button> : null}
        {data?.next_cursor ? <Button kind="plain" onClick={() => setCursors((c) => [...c, data.next_cursor!])}>{t("auditLog.older")}</Button> : null}
      </div>
      {shown ? (
        <Dialog wide title={`${action(shown.action)} · ${number(shown.seq)}`} close={t("close")} onClose={() => setShown(null)}>
          <p>{date(shown.at, true)} · {shown.by ? <bdi>{shown.by}</bdi> : code("actor", shown.actor_type)} · <Code>{shown.target_type} {shown.target}</Code></p>
          <pre dir="ltr" tabIndex={0} className="max-h-[60dvh] overflow-auto rounded-xl bg-raise p-4 text-start text-sm">{JSON.stringify(shown.data, null, 2)}</pre>
        </Dialog>
      ) : null}
    </>
  );
}
