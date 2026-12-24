"use client";
import { useState, type FormEvent, type ReactNode } from "react";
import { useAction, useApi } from "@kyc/ui/api";
import { Button, Dialog, Field, Notice, Select } from "@kyc/ui/parts";
import { useI18n } from "@/i18n";
import type { CaseSummary } from "@/types";
import type { FilterOptions } from "./CaseFilters";
import { Failure, useLoad } from "./load";
import { useMe } from "./Shell";

export interface HandlingState { assigned_to: { id: string; name: string; me: boolean } | null; escalated: { at: string; by: string; reason_code: string } | null }
const CLOSED = ["APPROVED", "REJECTED", "EXPIRED", "CANCELLED"];
const WHY = ["UNSURE_DOCUMENT", "UNSURE_PERSON", "POSSIBLE_FRAUD", "KNOWN_TO_REVIEWER", "OTHER"];

/** Who looks after the case. Taking it is a courtesy to colleagues; escalating is a rule that the API enforces. */
export function Handling({ c, onDone }: { c: CaseSummary; onDone: () => void }): ReactNode {
  const { t, code, date } = useI18n();
  const api = useApi();
  const { may, role } = useMe();
  const { busy, failure, run } = useAction();
  const { data, failure: notLoaded, reload } = useLoad<HandlingState>(`/admin/cases/${c.case_id}/handling`);
  const [open, setOpen] = useState<"assign" | "escalate" | null>(null);
  if (!data) return <Failure failure={notLoaded} retry={reload} />;
  const change = (path: "assign" | "escalate", body: object): void => run(async () => { await api.post(`/admin/cases/${c.case_id}/${path}`, body); setOpen(null); reload(); onDone(); });
  const active = !CLOSED.includes(c.status);
  const senior = role === "SENIOR_REVIEWER";
  return (
    <section aria-label={t("case.reviewer")} className="grid gap-3 rounded-2xl border border-line bg-card p-5">
      <div className="flex flex-wrap items-center gap-3">
        <p className="me-auto">{t("case.reviewer")}: <strong>{data.assigned_to ? <bdi>{data.assigned_to.name}</bdi> : t("filter.nobody")}</strong></p>
        {active && may.decide && !data.assigned_to && (senior || !data.escalated) ? <Button kind="plain" small busy={busy} onClick={() => change("assign", { admin_id: "me" })}>{t("handling.take")}</Button> : null}
        {active && data.assigned_to?.me ? <Button kind="plain" small busy={busy} onClick={() => change("assign", { admin_id: null })}>{t("handling.release")}</Button> : null}
        {active && may.operate ? <Button kind="plain" small onClick={() => setOpen("assign")}>{t("handling.assign")}</Button> : null}
        {active && may.decide && !data.escalated ? <Button kind="plain" small onClick={() => setOpen("escalate")}>{t("handling.escalate")}</Button> : null}
        {active && senior && data.escalated ? <Button kind="plain" small busy={busy} onClick={() => change("escalate", { reason_code: null })}>{t("handling.deescalate")}</Button> : null}
      </div>
      {data.escalated ? <Notice tone="warn">{t("handling.escalated", { by: data.escalated.by, at: date(data.escalated.at, true), why: code("escalation", data.escalated.reason_code) })}</Notice> : null}
      {open ? null : <Failure failure={failure} />}
      {open === "assign" ? <Dialog title={t("handling.assign")} close={t("close")} onClose={() => setOpen(null)}><Assign now={data} busy={busy} onSave={(admin_id) => change("assign", { admin_id })} /><Failure failure={failure} /></Dialog> : null}
      {open === "escalate" ? <Dialog title={t("handling.escalate")} close={t("close")} onClose={() => setOpen(null)}><Escalate busy={busy} onSave={(reason_code) => change("escalate", { reason_code })} /><Failure failure={failure} /></Dialog> : null}
    </section>
  );
}

function Assign({ now, busy, onSave }: { now: HandlingState; busy: boolean; onSave: (id: string | null) => void }): ReactNode {
  const { t, code } = useI18n();
  const { data, failure } = useLoad<FilterOptions>("/admin/case-filters");
  const [who, setWho] = useState(now.assigned_to?.id ?? "");
  if (!data) return <Failure failure={failure} />;
  return (
    <form onSubmit={(e: FormEvent) => { e.preventDefault(); onSave(who || null); }} className="grid gap-4">
      <Field label={t("case.reviewer")} {...(now.escalated ? { hint: t("handling.seniorOnly") } : {})}>{(p) => (
        <Select {...p} value={who} onChange={(e) => setWho(e.target.value)}>
          <option value="">{t("filter.nobody")}</option>
          {data.reviewers.filter((r) => !now.escalated || r.role === "SENIOR_REVIEWER").map((r) => <option key={r.id} value={r.id}>{`${r.name} (${code("role", r.role)})`}</option>)}
        </Select>
      )}</Field>
      <Button type="submit" busy={busy}>{t("settings.save")}</Button>
    </form>
  );
}

function Escalate({ busy, onSave }: { busy: boolean; onSave: (reason: string) => void }): ReactNode {
  const { t, code } = useI18n();
  const [why, setWhy] = useState("");
  return (
    <form onSubmit={(e: FormEvent) => { e.preventDefault(); onSave(why); }} className="grid gap-4">
      <p>{t("handling.escalate.text")}</p>
      <Field label={t("act.reason")}>{(p) => (
        <Select {...p} required value={why} onChange={(e) => setWhy(e.target.value)}>
          <option value="" disabled>{t("act.choose")}</option>
          {WHY.map((r) => <option key={r} value={r}>{code("escalation", r)}</option>)}
        </Select>
      )}</Field>
      <Button type="submit" busy={busy} disabled={!why}>{t("handling.escalate")}</Button>
    </form>
  );
}
