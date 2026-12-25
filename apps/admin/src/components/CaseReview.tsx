"use client";
import Link from "next/link";
import { useCallback, useState, type FormEvent, type ReactNode } from "react";
import { useAction, useApi } from "@kyc/ui/api";
import { Button, DataTable, Field, Notice, Title } from "@kyc/ui/parts";
import { useI18n } from "@/i18n";
import type { AuditEntry, CaseSummary, DocumentField, Page, Review, SupportRequest, TimelineEntry } from "@/types";
import { Actions } from "./Actions";
import { Declarations, Results } from "./Checks";
import { CaseCosts } from "./Costs";
import { Files } from "./Files";
import { Handling } from "./Handling";
import { Code, Failure, Status, useLoad } from "./load";
import { clock } from "./playback";
import { Recordings } from "./Recordings";
import { Report } from "./Report";
import { useMe, usePageTitle } from "./Shell";

const Panel = ({ title, id, children }: { title: string; id?: string; children: ReactNode }): ReactNode => (
  <section id={id} tabIndex={id ? -1 : undefined} className="grid content-start gap-4 rounded-2xl border border-line bg-card p-5 *:min-w-0">
    <h2 className="text-lg font-bold">{title}</h2>
    {children}
  </section>
);

/** What the user confirmed beside what was read from the document. */
const byName = (fields: DocumentField[]): DocumentField[] => [...fields].sort((a, b) => a.name.localeCompare(b.name) || Number(b.source === "USER") - Number(a.source === "USER"));

export function CaseReview({ id }: { id: string }): ReactNode {
  const { t, code, date, number } = useI18n();
  const { may } = useMe();
  // A platform administrator runs the case without seeing who the person is.
  const { data: c, failure, reload } = useLoad<CaseSummary | Review>(may.openEvidence ? `/admin/cases/${id}` : `/verification-cases/${id}`);
  usePageTitle(c?.external_user_id ?? t("cases.title"));
  if (!c) return failure ? <Failure failure={failure} retry={reload} /> : <p role="status" className="text-soft">{t("loading")}</p>;

  const review = "timeline" in c ? c : null;
  const facts: [string, ReactNode][] = [
    [t("status"), <Status key="s" value={c.status}>{code("status", c.status)}</Status>],
    [t("case.reason"), code("reason", c.reason_code)],
    [t("request.priority"), code("priority", c.priority)],
    [t("case.created"), date(c.created_at, true)],
    ...(review?.submitted_at ? [[t("case.submitted"), date(review.submitted_at, true)] as [string, ReactNode]] : []),
    ...(c.due_at ? [[t("case.due"), date(c.due_at, true)] as [string, ReactNode]] : []),
    ...(review?.decision ? [[t("decision"), <span key="d">{code("why", review.decision.reason_code)}<br /><span className="text-sm text-soft">{t("decision.by", { name: review.decision.by ?? "–", date: date(review.decision.at, true) })}</span></span>] as [string, ReactNode]] : []),
  ];
  return (
    <>
      <div>
        <Link href="/" className="text-sm text-main underline underline-offset-4">{t("nav.cases")}</Link>
        <Title><Code>{c.external_user_id}</Code></Title>
        <p className="text-sm text-soft"><Code>{c.case_id}</Code></p>
      </div>
      <Failure failure={failure} retry={reload} />
      <dl className="grid gap-4 rounded-2xl border border-line bg-card p-5 sm:grid-cols-2 lg:grid-cols-3">
        {facts.map(([name, value]) => <div key={name}><dt className="text-sm text-soft">{name}</dt><dd>{value}</dd></div>)}
      </dl>
      <Handling c={c} onDone={reload} />
      {review ? <Support items={review.support_requests} onDone={reload} /> : <Notice>{t("case.limited")}</Notice>}
      {c.status === "UNDER_REVIEW" && may.decide && c.steps.some((s) => s.code === "NOT_CONFIGURED") ? <Notice tone="warn">{t("manual")}</Notice> : null}
      {review ? <Panel title={t("report")}><Report c={review} /></Panel> : null}
      {review ? (
        <div className="grid gap-5 xl:grid-cols-2 *:min-w-0">
          <Panel title={t("details")}>
            {review.document ? (
              <>
                <p>{t("details.document")}: <strong>{code("document", review.document.type)}</strong> (<Code>{review.document.country}</Code>)</p>
                <DataTable
                  caption={t("details")} rows={byName(review.document.fields)} rowKey={(f) => f.id} rowId={(f) => f.id} empty={t("details.empty")}
                  columns={[
                    { key: "name", header: t("field"), cell: (f) => code("field", f.name) },
                    { key: "source", header: t("field.source"), nowrap: true, cell: (f) => <>{code("source", f.source)}{f.confidence === null ? null : <span className="text-soft"> ({t("percent", { n: number(Math.round(f.confidence * 100)) })})</span>}</> },
                    { key: "original", header: t("field.original"), cell: (f) => <bdi className="font-semibold">{f.original}</bdi> },
                    { key: "normalized", header: t("field.normalized"), cell: (f) => <bdi>{f.normalized}</bdi> },
                    { key: "check", header: t("note"), cell: (f) => (f.check ? <span className="text-warn">{code("code", f.check)}</span> : "–") },
                  ]}
                />
              </>
            ) : <p className="text-soft">{t("details.empty")}</p>}
          </Panel>
          <Panel title={t("files")}><Files items={review.evidence} /></Panel>
        </div>
      ) : null}

      {review?.declarations.length ? <Panel title={t("spoken")}><Declarations items={review.declarations} /></Panel> : null}
      {review ? <Panel title={t("checks")}><Results items={review.results} /></Panel> : null}

      <Actions c={c} onDone={reload} />

      <Panel title={t("steps")}>
        <DataTable
          caption={t("steps")} rows={c.steps} rowKey={(s) => s.id} rowId={(s) => s.id} empty="–"
          columns={[
            { key: "type", header: t("step"), cell: (s) => code("step", s.type) },
            { key: "status", header: t("status"), nowrap: true, cell: (s) => <Status value={s.status}>{code("stepStatus", s.status)}</Status> },
            { key: "attempts", header: t("attempts"), align: "end", cell: (s) => number(s.attempts) },
            ...(review ? [{ key: "code", header: t("note"), cell: (s: Review["steps"][number]) => (s.code ? code("code", s.code) : "–") }] : []),
          ]}
        />
      </Panel>

      {review ? (
        <>
          <Notes c={review} onDone={reload} />
          <Panel title={t("consents")}>
            <DataTable
              caption={t("consents")} rows={review.consents} rowKey={(x) => `${x.kind}-${x.at}`} empty="–"
              columns={[
                { key: "kind", header: t("consents"), cell: (x) => code("consent", x.kind) },
                { key: "accepted", header: t("decision"), nowrap: true, cell: (x) => t(x.accepted ? "consent.yes" : "consent.no") },
                { key: "version", header: t("consent.version"), nowrap: true, cell: (x) => <Code>{x.version} · {x.language}</Code> },
                { key: "at", header: t("time"), nowrap: true, cell: (x) => date(x.at, true) },
              ]}
            />
          </Panel>
          <Calls c={review} />
          <History items={review.timeline} />
        </>
      ) : null}
      {may.operate ? <Panel title={t("costs.title")}><CaseCosts caseId={c.case_id} /></Panel> : null}
      {may.audit ? <Audit id={c.case_id} /> : null}
    </>
  );
}

function Support({ items, onDone }: { items: SupportRequest[]; onDone: () => void }): ReactNode {
  const { t, code, date } = useI18n();
  const api = useApi();
  const { busy, failure, run } = useAction();
  if (items.length === 0) return null;
  return (
    <Panel title={t("help")}>
      <Failure failure={failure} />
      <DataTable
        caption={t("help")} rows={items} rowKey={(s) => s.id} rowId={(s) => s.id} empty="–"
        columns={[
          { key: "kind", header: t("help"), cell: (s) => <span className={s.handled_at ? "" : "font-semibold"}>{code("help", s.kind)}</span> },
          { key: "at", header: t("time"), nowrap: true, cell: (s) => date(s.at, true) },
          { key: "state", header: t("status"), nowrap: true, cell: (s) => (s.handled_at ? `${t("help.done")} · ${date(s.handled_at, true)}` : <span className="font-semibold text-warn">{t("help.open")}</span>) },
          { key: "act", header: t("actions"), headerHidden: true, align: "end", nowrap: true, cell: (s) => (s.handled_at ? null : <Button kind="plain" small busy={busy} aria-label={`${t("help.handled")}: ${code("help", s.kind)}, ${date(s.at, true)}`} onClick={() => run(async () => { await api.post(`/admin/support-requests/${s.id}/handled`); onDone(); })}>{t("help.handled")}</Button>) },
        ]}
      />
    </Panel>
  );
}

function Notes({ c, onDone }: { c: Review; onDone: () => void }): ReactNode {
  const { t, date } = useI18n();
  const api = useApi();
  const { busy, failure, run } = useAction();
  const [text, setText] = useState("");
  const submit = (e: FormEvent): void => {
    e.preventDefault();
    run(async () => {
      await api.post(`/admin/cases/${c.case_id}/notes`, { text });
      setText("");
      onDone();
    });
  };
  return (
    <Panel title={t("notes")}>
      {c.notes.length ? (
        <ul className="grid gap-3">{c.notes.map((n) => <li key={`${n.at}-${n.by}`} className="rounded-xl bg-raise px-4 py-3"><p className="text-sm text-soft"><bdi>{n.by}</bdi> · {date(n.at, true)}</p><p dir="auto" className="whitespace-pre-wrap">{n.text}</p></li>)}</ul>
      ) : <p className="text-soft">{t("notes.empty")}</p>}
      <form onSubmit={submit} className="grid gap-3">
        <Field label={t("notes.label")}>{(p) => <textarea {...p} dir="auto" rows={3} maxLength={4000} required value={text} onChange={(e) => setText(e.target.value)} className="w-full rounded-xl border border-line bg-card p-3" />}</Field>
        <Failure failure={failure} />
        <Button type="submit" kind="plain" busy={busy} disabled={!text.trim()} className="justify-self-start">{t("notes.add")}</Button>
      </form>
    </Panel>
  );
}

/** An entry of the timeline in words: what happened, and more about it. */
function useEntry(): { what: (e: TimelineEntry) => string; detail: (e: TimelineEntry) => string } {
  const { code } = useI18n();
  /** A change of status is named after the status it led to. */
  const what = useCallback((e: TimelineEntry): string => {
    const [, status] = e.type.split("verification.");
    return status ? code("status", status === "started" ? "IN_PROGRESS" : status.toUpperCase()) : code("event", e.type);
  }, [code]);
  const detail = useCallback(({ type, data }: TimelineEntry): string => [
    data.step ? code("step", data.step) : null, data.status ? code(type.startsWith("recording.") ? "recording" : "stepStatus", data.status) : null, data.error ? code("recordingError", data.error) : null, data.code ? code("code", data.code) : null,
    ...(data.steps ?? []).map((s) => code("step", s)), ...(data.fields ?? []).map((f) => code("field", f)), data.reason_code ? (["why", "escalation", "reason"].map((group) => code(group, data.reason_code!)).find((text) => text !== data.reason_code) ?? data.reason_code) : null,
  ].filter(Boolean).join(" · "), [code]);
  return { what, detail };
}

function Calls({ c }: { c: Review }): ReactNode {
  const { t, code, date } = useI18n();
  const { what, detail } = useEntry();
  const describe = useCallback((e: TimelineEntry) => [what(e), detail(e)].filter(Boolean).join(": "), [detail, what]);
  return (
    <Panel title={t("recordings")} id="conversations">
      <DataTable
        caption={t("callList")} rows={c.calls} rowKey={(x) => x.id} rowId={(x) => x.id} empty={t("callList.empty")}
        columns={[
          { key: "at", header: t("recordings.call"), nowrap: true, cell: (x) => date(x.created_at, true) },
          { key: "mode", header: t("recordings.content"), nowrap: true, cell: (x) => code("mode", x.mode) },
          { key: "language", header: t("language"), nowrap: true, cell: (x) => code("language", x.language) },
          { key: "length", header: t("recordings.length"), align: "end", nowrap: true, cell: (x) => (x.seconds === null ? "–" : <Code>{clock(x.seconds * 1000)}</Code>) },
          { key: "end", header: t("callList.end"), cell: (x) => (x.end_reason ? code("callEnd", x.end_reason) : "–") },
        ]}
      />
      <Recordings caseId={c.case_id} timeline={c.timeline} describe={describe} />
    </Panel>
  );
}

function History({ items }: { items: TimelineEntry[] }): ReactNode {
  const { t, code, date } = useI18n();
  const { what, detail } = useEntry();
  return (
    <Panel title={t("history")}>
      <DataTable
        caption={t("history")} rows={items} rowKey={(e) => e.id} rowId={(e) => e.id} empty="–"
        columns={[
          { key: "at", header: t("time"), nowrap: true, cell: (e) => date(e.at, true) },
          { key: "what", header: t("history.event"), nowrap: true, cell: what },
          { key: "detail", header: t("note"), cell: (e) => detail(e) || "–" },
          { key: "who", header: t("history.actor"), nowrap: true, cell: (e) => code("actor", e.actor) },
        ]}
      />
    </Panel>
  );
}

function Audit({ id }: { id: string }): ReactNode {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  return <Panel title={t("audit")}>{open ? <AuditTable id={id} /> : <Button kind="plain" className="justify-self-start" onClick={() => setOpen(true)}>{t("audit.show")}</Button>}</Panel>;
}
function AuditTable({ id }: { id: string }): ReactNode {
  const { t, code, date } = useI18n();
  const [cursor, setCursor] = useState("");
  const { data, failure, reload } = useLoad<Page<AuditEntry>>(`/verification-cases/${id}/audit-events${cursor ? `?cursor=${cursor}` : ""}`);
  if (!data) return failure ? <Failure failure={failure} retry={reload} /> : <p role="status" className="text-soft">{t("loading")}</p>;
  return (
    <>
      <DataTable
        caption={t("audit")} rows={data.items} rowKey={(e) => String(e.seq)} empty="–"
        columns={[
          { key: "seq", header: "#", align: "end", cell: (e) => <Code>{e.seq}</Code> },
          { key: "at", header: t("time"), nowrap: true, cell: (e) => date(e.at, true) },
          { key: "action", header: t("audit.action"), cell: (e) => <Code>{e.action}</Code> },
          { key: "actor", header: t("audit.actor"), cell: (e) => <>{code("actor", e.actor_type)}{e.actor_id ? <><br /><Code>{e.actor_id}</Code></> : null}</> },
          { key: "hash", header: t("audit.fingerprint"), nowrap: true, cell: (e) => <span title={e.hash}><Code>{e.hash.slice(0, 16)}…</Code></span> },
        ]}
      />
      {data.next_cursor ? <Button kind="plain" className="justify-self-start" onClick={() => setCursor(data.next_cursor!)}>{t("more")}</Button> : null}
    </>
  );
}
