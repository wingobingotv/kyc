"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent, type ReactNode } from "react";
import { useAction, useApi } from "@kyc/ui/api";
import { Button, buttonClass, DataTable, Dialog, Field, Notice, Title } from "@kyc/ui/parts";
import { useI18n } from "@/i18n";
import type { Page } from "@/types";
import { Code, Failure, Status, useLoad } from "./load";
import { usePageTitle } from "./Shell";

export interface RuleRun {
  id: string;
  at: string;
  rule: { id: string; name: string; version: number };
  external_user_id: string;
  signal: { id: string; type: string; occurred_at: string; attributes: Record<string, string | number | boolean> | null };
  outcome: string;
  code: string | null;
  case_id: string | null;
  waiting: boolean;
  closed: { at: string; by: string; note: string } | null;
}

/** What the rules did, and the investigations that wait for a person. */
export function Signals({ open, cursor }: { open: boolean; cursor: string }): ReactNode {
  const { t, code, date } = useI18n();
  const router = useRouter();
  usePageTitle(t("signals.title"));
  const [chosen, setChosen] = useState<RuleRun | null>(null);
  const { data, failure, reload } = useLoad<Page<RuleRun>>(`/rule-runs?${new URLSearchParams({ limit: "50", ...(open ? { open: "true" } : {}), ...(cursor ? { cursor } : {}) })}`);
  return (
    <>
      <div>
        <Title>{t("signals.title")}</Title>
        <p className="max-w-3xl text-soft">{t("signals.text")}</p>
      </div>
      <label className="flex min-h-12 cursor-pointer items-center gap-2 justify-self-start">
        <input type="checkbox" checked={open} onChange={(e) => router.replace(e.target.checked ? "/signals" : "/signals?all=true")} className="size-5 accent-[var(--main)]" />
        {t("signals.open")}
      </label>
      <Failure failure={failure} retry={reload} />
      {data ? (
        <DataTable
          caption={t("signals.title")} rows={data.items} rowKey={(r) => r.id} empty={open ? t("signals.none") : t("signals.empty")}
          columns={[
            { key: "at", header: t("time"), nowrap: true, cell: (r) => date(r.at, true) },
            { key: "user", header: t("case.user"), cell: (r) => <Code>{r.external_user_id}</Code> },
            { key: "signal", header: t("signal"), cell: (r) => <Code>{r.signal.type}</Code> },
            { key: "rule", header: t("signals.rule"), cell: (r) => <bdi>{r.rule.name}</bdi> },
            { key: "outcome", header: t("signals.outcome"), cell: (r) => <Status value={r.waiting ? "UNDER_REVIEW" : ""}>{code("outcome", r.outcome)}</Status> },
            { key: "case", header: t("signals.case"), cell: (r) => (r.case_id ? <Link href={`/cases/${r.case_id}`} className="text-main underline underline-offset-4">{t("signals.toCase")}</Link> : "–") },
            { key: "do", header: t("actions"), headerHidden: true, align: "end", nowrap: true, cell: (r) => <Button kind="plain" small onClick={() => setChosen(r)} aria-label={`${t("signals.look")}: ${r.external_user_id}`}>{t("signals.look")}</Button> },
          ]}
        />
      ) : failure ? null : <p role="status" className="text-soft">{t("loading")}</p>}
      {data?.next_cursor ? <Link href={`/signals?${new URLSearchParams({ ...(open ? {} : { all: "true" }), cursor: data.next_cursor })}`} className={`justify-self-start ${buttonClass("plain")}`}>{t("more")}</Link> : null}
      {chosen ? <Dialog title={t("signals.about", { user: chosen.external_user_id })} close={t("close")} onClose={() => setChosen(null)} wide><Details run={chosen} onDone={() => { setChosen(null); reload(); }} /></Dialog> : null}
    </>
  );
}

function Details({ run: r, onDone }: { run: RuleRun; onDone: () => void }): ReactNode {
  const { t, code, date, number } = useI18n();
  const api = useApi();
  const { busy, failure, run } = useAction();
  const [note, setNote] = useState("");
  const submit = (e: FormEvent): void => {
    e.preventDefault();
    run(async () => { await api.post(`/rule-runs/${r.id}/close`, { note: note.trim() }); onDone(); });
  };
  return (
    <>
      <p>{code("outcome", r.outcome)}{r.code ? <>: <strong>{r.outcome === "FAILED" ? <Code>{r.code}</Code> : code("reason", r.code)}</strong></> : null}</p>
      {r.outcome === "FAILED" ? <Notice tone="warn">{t("signals.failed")}</Notice> : null}
      <p className="text-soft">{t("signals.occurred", { at: date(r.signal.occurred_at, true) })}</p>
      {r.signal.attributes ? (
        <DataTable
          caption={t("signals.facts")} rows={Object.entries(r.signal.attributes)} rowKey={([name]) => name} empty="–"
          columns={[
            { key: "name", header: t("rule.fact"), cell: ([name]) => <Code>{name}</Code> },
            { key: "value", header: t("rule.value"), cell: ([, v]) => (typeof v === "number" ? number(v) : typeof v === "boolean" ? t(v ? "yes" : "no") : <bdi>{v}</bdi>) },
          ]}
        />
      ) : <p className="text-soft">{t("signals.forgotten")}</p>}
      {r.closed ? (
        <div className="rounded-xl bg-raise px-4 py-3"><p className="text-sm text-soft">{t("signals.closed", { by: r.closed.by, at: date(r.closed.at, true) })}</p><p dir="auto" className="whitespace-pre-wrap">{r.closed.note}</p></div>
      ) : r.waiting ? (
        <form onSubmit={submit} className="grid gap-4">
          <Notice>{t("signals.fair")}</Notice>
          <Field label={t("signals.note")} hint={t("signals.note.hint")}>{(p) => <textarea {...p} dir="auto" rows={4} required minLength={5} maxLength={4000} value={note} onChange={(e) => setNote(e.target.value)} className="w-full rounded-xl border border-line bg-card p-3" />}</Field>
          <Failure failure={failure} />
          <Button type="submit" busy={busy} className="justify-self-start">{t("signals.close")}</Button>
        </form>
      ) : null}
    </>
  );
}
