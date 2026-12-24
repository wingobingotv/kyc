"use client";
import { useState, type FormEvent, type ReactNode } from "react";
import { useAction, useApi } from "@kyc/ui/api";
import { Button, Choice, DataTable, Dialog, Field, Input, Notice, Title } from "@kyc/ui/parts";
import { useI18n } from "@/i18n";
import { fromDraft, inWords, newGroup, SIGN, toDraftGroup, type Condition, type FactType } from "./condition";
import { ConditionEditor } from "./ConditionEditor";
import { Code, Failure, Status, useLoad } from "./load";
import { newRequest, ReasonField, RequestFields, type RequestFieldsValue } from "./RequestFields";
import { useMe, usePageTitle } from "./Shell";

type VerifyAction = RequestFieldsValue & { type: "VERIFY"; due_days: number | null };
interface Definition {
  name: string;
  mode: "off" | "watch" | "on";
  priority: number;
  signals: string[];
  condition: Condition;
  cooldown_hours: number;
  action: VerifyAction | { type: "INVESTIGATE"; reason_code: string };
}
export interface RuleItem extends Definition {
  id: string;
  version: number;
  outcomes: Record<string, number>;
  versions: { version: number; at: string; by: string; definition: Definition }[];
}
export interface RuleList { items: RuleItem[]; workflows: string[]; known: { signals: string[]; facts: { name: string; type: FactType }[] } }
interface Trial { checked: number; more: boolean; items: { outcome: string; compared: { fact: string; op: string; value: unknown; actual: unknown; met: boolean }[]; signal_id: string | null; external_user_id: string | null; type: string; at: string }[] }

export function Rules(): ReactNode {
  const { t, code, number } = useI18n();
  const { may } = useMe();
  usePageTitle(t("rules.title"));
  const { data, failure, reload } = useLoad<RuleList>("/rules");
  const [open, setOpen] = useState<RuleItem | "new" | null>(null);
  const [history, setHistory] = useState<RuleItem | null>(null);
  const words = { all: t("rule.and"), any: t("rule.or") };
  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <Title>{t("rules.title")}</Title>
          <p className="max-w-3xl text-soft">{t("rules.text")}</p>
        </div>
        {may.settings && data ? <Button onClick={() => setOpen("new")}>{t("rules.add")}</Button> : null}
      </div>
      <Failure failure={failure} retry={reload} />
      {data ? (
        <DataTable
          caption={t("rules.title")} rows={data.items} rowKey={(r) => r.id} empty={t("rules.empty")}
          columns={[
            { key: "priority", header: t("rule.order"), align: "end", cell: (r) => number(r.priority) },
            { key: "name", header: t("rule.name"), cell: (r) => <bdi className="font-semibold">{r.name}</bdi> },
            { key: "mode", header: t("status"), nowrap: true, cell: (r) => <Status value={r.mode === "on" ? "APPROVED" : r.mode === "watch" ? "RETRY" : ""}>{t(`rule.mode.${r.mode}`)}</Status> },
            { key: "condition", header: t("rule.condition"), cell: (r) => <Code>{inWords(r.condition, words)}</Code> },
            { key: "action", header: t("rule.action"), cell: (r) => <>{t(`rule.action.${r.action.type}`)}<br /><span className="text-soft">{code("reason", r.action.reason_code)}</span></> },
            { key: "outcomes", header: t("rule.last30"), cell: (r) => (Object.keys(r.outcomes).length ? <ul>{Object.entries(r.outcomes).map(([o, n]) => <li key={o}>{code("outcome", o)}: {number(n)}</li>)}</ul> : "–") },
            { key: "do", header: t("actions"), headerHidden: true, align: "end", nowrap: true, cell: (r) => (
              <span className="inline-flex gap-2">
                <Button kind="plain" small onClick={() => setOpen(r)} aria-label={`${may.settings ? t("rule.edit") : t("rule.try")}: ${r.name}`}>{may.settings ? t("rule.edit") : t("rule.try")}</Button>
                <Button kind="plain" small onClick={() => setHistory(r)} aria-label={`${t("rule.versions")}: ${r.name}`}>{t("rule.versions")}</Button>
              </span>
            ) },
          ]}
        />
      ) : failure ? null : <p role="status" className="text-soft">{t("loading")}</p>}
      {open && data ? (
        <Dialog title={open === "new" ? t("rules.add") : open.name} close={t("close")} onClose={() => setOpen(null)} wide>
          <RuleForm saved={open === "new" ? null : open} list={data} onSaved={() => { setOpen(null); reload(); }} />
        </Dialog>
      ) : null}
      {history ? (
        <Dialog title={`${t("rule.versions")}: ${history.name}`} close={t("close")} onClose={() => setHistory(null)} wide>
          <DataTable
            caption={t("rule.versions")} rows={history.versions} rowKey={(v) => String(v.version)} empty="–"
            columns={[
              { key: "version", header: t("rule.version"), align: "end", cell: (v) => number(v.version) },
              { key: "at", header: t("time"), nowrap: true, cell: (v) => <Time at={v.at} /> },
              { key: "by", header: t("rule.by"), cell: (v) => <bdi>{v.by}</bdi> },
              { key: "mode", header: t("status"), nowrap: true, cell: (v) => t(`rule.mode.${v.definition.mode}`) },
              { key: "condition", header: t("rule.condition"), cell: (v) => <Code>{inWords(v.definition.condition, words)}</Code> },
              { key: "action", header: t("rule.action"), cell: (v) => t(`rule.action.${v.definition.action.type}`) },
            ]}
          />
        </Dialog>
      ) : null}
    </>
  );
}
function Time({ at }: { at: string }): ReactNode {
  const { date } = useI18n();
  return date(at, true);
}

const list = (text: string): string[] => [...new Set(text.split(/[\s,،]+/).map((s) => s.trim().toUpperCase()).filter(Boolean))];

function RuleForm({ saved, list: { workflows, known }, onSaved }: { saved: RuleItem | null; list: RuleList; onSaved: () => void }): ReactNode {
  const { t, code, number } = useI18n();
  const api = useApi();
  const { may } = useMe();
  const { busy, failure, run } = useAction();
  const [form, setForm] = useState({ name: saved?.name ?? "", mode: saved?.mode ?? "watch", priority: saved?.priority ?? 100, signals: saved?.signals.join(", ") ?? "", cooldown: saved?.cooldown_hours ?? 24 });
  const [group, setGroup] = useState(() => (saved ? toDraftGroup(saved.condition) : newGroup()));
  const [kind, setKind] = useState(saved?.action.type ?? "VERIFY");
  const before = saved?.action.type === "VERIFY" ? saved.action : null;
  const [request, setRequest] = useState<RequestFieldsValue>(before ?? { ...newRequest(workflows[0]), reason_code: saved?.action.reason_code ?? "" });
  const [days, setDays] = useState(before ? before.due_days : 14);
  const [trial, setTrial] = useState<Trial | null>(null);
  const change = (part: Partial<typeof form>): void => { setTrial(null); setForm((f) => ({ ...f, ...part })); };

  const definition = (): Definition => ({
    name: form.name.trim(), mode: form.mode, priority: form.priority, signals: list(form.signals), condition: fromDraft(group), cooldown_hours: form.cooldown,
    action: kind === "INVESTIGATE" ? { type: "INVESTIGATE", reason_code: request.reason_code } : {
      type: "VERIFY", workflow_id: request.workflow_id, reason_code: request.reason_code, call_mode: request.call_mode, due_days: days, restriction_level: request.restriction_level,
      redirect_after_login: request.redirect_after_login, send_email: request.send_email, priority: request.priority,
    },
  });
  // Both buttons send the form, so the browser checks the fields before a trial as well.
  const submit = (e: FormEvent<HTMLFormElement>): void => {
    e.preventDefault();
    const tryIt = (e.nativeEvent as SubmitEvent).submitter?.getAttribute("name") === "try";
    run(async () => {
      if (tryIt) return setTrial(await api.post<Trial>("/rules/test", { rule: definition(), days: 30 }));
      await api.post(saved ? `/rules/${saved.id}` : "/rules", { ...(saved ? { expected_version: saved.version } : {}), ...definition() });
      onSaved();
    });
  };
  const problem = failure?.details.find((d) => d.field === "condition")?.rule;
  const number_ = (label: string, value: number, min: number, max: number, set: (n: number) => void, hint: string): ReactNode => (
    <Field label={label} hint={hint}>{(p) => <Input {...p} type="number" required min={min} max={max} value={value} onChange={(e) => set(e.target.valueAsNumber || 0)} />}</Field>
  );
  return (
    <form onSubmit={submit} className="grid gap-5 *:min-w-0">
      <datalist id="known-facts">{known.facts.map((f) => <option key={f.name} value={f.name} />)}</datalist>
      <datalist id="known-signals">{known.signals.map((s) => <option key={s} value={s} />)}</datalist>
      <div className="grid gap-4 sm:grid-cols-2 *:min-w-0">
        <Field label={t("rule.name")} error={failure?.details.some((d) => d.field === "name") ? t("rule.name.taken") : undefined}>{(p) => <Input {...p} dir="auto" required maxLength={80} value={form.name} onChange={(e) => change({ name: e.target.value })} />}</Field>
        <Field label={t("rule.signals")} hint={t("rule.signals.hint")}>{(p) => <Input {...p} dir="ltr" list="known-signals" value={form.signals} onChange={(e) => change({ signals: e.target.value })} placeholder="WITHDRAWAL_REQUESTED" />}</Field>
        {number_(t("rule.order"), form.priority, 1, 1000, (priority) => change({ priority }), t("rule.order.hint"))}
        {number_(t("rule.cooldown"), form.cooldown, 0, 8760, (cooldown) => change({ cooldown }), t("rule.cooldown.hint"))}
      </div>
      <fieldset className="grid gap-2">
        <legend className="mb-1.5 font-semibold">{t("status")}</legend>
        {(["watch", "on", "off"] as const).map((mode) => <Choice key={mode} type="radio" name="mode" checked={form.mode === mode} onChange={() => change({ mode })} title={t(`rule.mode.${mode}`)} detail={t(`rule.mode.${mode}.detail`)} />)}
      </fieldset>
      <div className="grid gap-2 *:min-w-0">
        <p className="font-semibold">{t("rule.condition")}</p>
        <p className="text-sm text-soft">{t("rule.condition.hint")}</p>
        <ConditionEditor group={group} known={known.facts} onChange={(g) => { setTrial(null); setGroup(g); }} />
        {typeof problem === "string" ? <p role="alert" className="text-sm text-bad">{code("rule.problem", problem)}</p> : null}
      </div>
      <fieldset className="grid gap-4">
        <legend className="mb-1.5 font-semibold">{t("rule.action")}</legend>
        <Choice type="radio" name="action" checked={kind === "VERIFY"} onChange={() => { setTrial(null); setKind("VERIFY"); }} title={t("rule.action.VERIFY")} detail={t("rule.action.VERIFY.detail")} />
        <Choice type="radio" name="action" checked={kind === "INVESTIGATE"} onChange={() => { setTrial(null); setKind("INVESTIGATE"); }} title={t("rule.action.INVESTIGATE")} detail={t("rule.action.INVESTIGATE.detail")} />
        {kind === "VERIFY" ? (
          <>
            <RequestFields value={request} workflows={workflows} onChange={setRequest} />
            <Field label={t("rule.days")} hint={t("rule.days.hint")}>{(p) => <Input {...p} type="number" min={1} max={365} value={days ?? ""} onChange={(e) => setDays(Number.isNaN(e.target.valueAsNumber) ? null : e.target.valueAsNumber)} className="max-w-40" />}</Field>
          </>
        ) : <ReasonField value={request.reason_code} onChange={(reason_code) => setRequest({ ...request, reason_code })} />}
      </fieldset>
      <Failure failure={failure} />
      <div className="flex flex-wrap gap-3">
        {may.settings ? <Button type="submit" busy={busy}>{t("settings.save")}</Button> : null}
        <Button type="submit" name="try" kind="plain" busy={busy}>{t("rule.tryLast30")}</Button>
      </div>
      {trial ? <TrialResult trial={trial} /> : null}
      {trial?.more ? <Notice tone="warn">{t("rule.trial.more", { n: number(trial.checked) })}</Notice> : null}
    </form>
  );
}

function TrialResult({ trial }: { trial: Trial }): ReactNode {
  const { t, code, number, date } = useI18n();
  return (
    <section aria-live="polite" className="grid gap-3 *:min-w-0">
      <p className="font-semibold">{t("rule.trial.result", { met: number(trial.items.length), n: number(trial.checked) })}</p>
      <p className="text-sm text-soft">{t("rule.trial.nothing")}</p>
      <DataTable
        caption={t("rule.trial")} rows={trial.items} rowKey={(r) => r.signal_id!} empty={t("rule.trial.empty")}
        columns={[
          { key: "at", header: t("time"), nowrap: true, cell: (r) => date(r.at, true) },
          { key: "user", header: t("case.user"), cell: (r) => <Code>{r.external_user_id}</Code> },
          { key: "type", header: t("signal"), cell: (r) => <Code>{r.type}</Code> },
          { key: "outcome", header: t("rule.would"), nowrap: true, cell: (r) => code("outcome", r.outcome) },
          { key: "why", header: t("rule.why"), cell: (r) => <ul>{r.compared.map((c, i) => <li key={i} className={c.met ? "" : "text-soft"}><span aria-hidden>{c.met ? "✓" : "✗"}</span><span className="sr-only">{c.met ? t("yes") : t("no")}</span> <Code>{`${c.fact} = ${c.actual ?? "?"} ${SIGN[c.op] === "=" ? "" : `(${SIGN[c.op]} ${String(c.value)})`}`}</Code></li>)}</ul> },
        ]}
      />
    </section>
  );
}
