"use client";
import { useEffect, useState, type ReactNode } from "react";
import { useAction, useApi } from "@kyc/ui/api";
import { Button, Notice, Select } from "@kyc/ui/parts";
import { useI18n } from "@/i18n";
import type { Review } from "@/types";
import { Failure, Status, useLoad } from "./load";

const SECTIONS = ["CASE", "DOCUMENT", "LIVENESS", "FACE", "DECLARATION", "CONVERSATION", "RECORDING", "INCONSISTENCIES", "TECHNICAL", "TIMELINE", "NEXT"] as const;
interface Ref { type: string; id: string }
export interface Finding { id: string; section: string; kind: "FACT" | "ENGINE" | "UNCERTAIN" | "DECISION"; code: string; values: Record<string, string | number | null>; evidence: Ref[] }
export interface ReportData {
  waiting: boolean;
  versions: { version: number; created_at: string }[];
  report: {
    id: string; version: number; created_at: string;
    recommendation: { code: string; because: string[] };
    findings: Finding[];
    text: { status: "WAITING" | "WRITTEN" | "OFF" | "FAILED"; language: string; model: string | null; dropped: number; sentences: { section: string; text: string; evidence: Ref[] }[] };
  } | null;
}
const KIND_TONE = { FACT: "border-line text-soft", ENGINE: "border-main text-main", UNCERTAIN: "border-warn text-warn", DECISION: "border-ink text-ink" };
const RECOMMENDED: Record<string, "info" | "warn" | "bad"> = { READY_FOR_REVIEW: "info", FRAUD_INDICATORS: "bad" };

/** Shows the place on this page that a sentence rests on. A line of a conversation can only be shown once its recording is open. */
function show({ type, id }: Ref): void {
  const place = document.getElementById(id) ?? (type === "line" ? document.getElementById("conversations") : null);
  place?.scrollIntoView({ block: "center" });
  place?.focus({ preventScroll: true });
}

export function Report({ c }: { c: Review }): ReactNode {
  const { t, code, date, number } = useI18n();
  const api = useApi();
  const [version, setVersion] = useState<number | null>(null);
  const { data, failure, reload } = useLoad<ReportData>(`/verification-cases/${c.case_id}/report${version ? `?version=${version}` : ""}`);
  const { busy, failure: notAsked, run } = useAction();
  const text = useFinding();
  const name = useRefName(c);
  const running = data !== null && (data.waiting || data.report?.text.status === "WAITING");
  useEffect(() => {
    if (!running) return undefined;
    const again = setInterval(reload, 5000);
    return () => clearInterval(again);
  }, [reload, running]);
  if (!data) return failure ? <Failure failure={failure} retry={reload} /> : <p role="status" className="text-soft">{t("loading")}</p>;

  const { report } = data;
  const refs = (items: Ref[]): ReactNode => (
    <span className="flex flex-wrap gap-x-3 gap-y-1 text-sm">
      <span className="text-soft">{t("report.evidence")}:</span>
      {items.map((r) => <button key={`${r.type}-${r.id}`} type="button" onClick={() => show(r)} className="cursor-pointer text-start text-main underline underline-offset-4">{name(r)}</button>)}
    </span>
  );
  const again = <Button kind="plain" busy={busy} disabled={data.waiting || !c.submitted_at} onClick={() => run(async () => { await api.post(`/verification-cases/${c.case_id}/report`); setVersion(null); reload(); })}>{t(report ? "report.again" : "report.make")}</Button>;
  if (!report) return <><p className="text-soft">{t(data.waiting ? "report.waiting" : c.submitted_at ? "report.none" : "report.early")}</p><Failure failure={notAsked ?? failure} />{data.waiting ? null : <div>{again}</div>}</>;

  const { recommendation, findings, text: written } = report;
  return (
    <>
      <p className="text-sm text-soft">{t("report.text")}</p>
      <div className="flex flex-wrap items-end gap-3">
        {data.versions.length > 1 ? (
          <Select aria-label={t("report.version")} value={report.version} onChange={(e) => setVersion(Number(e.target.value))} className="max-w-80">
            {data.versions.map((v) => <option key={v.version} value={v.version}>{t("report.versionOf", { n: number(v.version), date: date(v.created_at, true) })}</option>)}
          </Select>
        ) : <p className="text-sm text-soft">{t("report.versionOf", { n: number(report.version), date: date(report.created_at, true) })}</p>}
        {again}
      </div>
      <Failure failure={notAsked ?? failure} />
      {data.waiting ? <p role="status" className="text-soft">{t("report.waiting")}</p> : null}
      <Notice tone={RECOMMENDED[recommendation.code] ?? "warn"}>
        <p className="font-bold">{code("recommendation", recommendation.code)}</p>
        <p className="text-sm">{t("report.youDecide")}</p>
        <ul className="mt-2 list-disc ps-5 text-sm">{findings.filter((f) => recommendation.because.includes(f.id)).map((f) => <li key={f.id}>{text(f)}</li>)}</ul>
      </Notice>
      <section aria-label={t("report.ai")} className="grid gap-3 rounded-xl border border-dashed border-line p-4">
        <h3 className="font-bold">{t("report.ai")}</h3>
        <p className="text-sm text-soft">{t("report.ai.text")}{written.model && written.status === "WRITTEN" ? ` ${t("report.ai.model", { model: written.model })}` : null}</p>
        {written.status === "WRITTEN" ? (
          <>
            {written.sentences.length ? <ul className="grid gap-3">{written.sentences.map((s) => <li key={s.text} className="grid gap-1"><p dir="auto" lang={written.language}>{s.text}</p>{refs(s.evidence)}</li>)}</ul> : <p>{t("report.ai.nothing")}</p>}
            {written.dropped ? <p className="text-sm text-warn">{t("report.ai.dropped", { n: number(written.dropped) })}</p> : null}
          </>
        ) : <p role={written.status === "WAITING" ? "status" : undefined}>{t(`report.ai.${written.status}`)}</p>}
      </section>
      {SECTIONS.map((section) => {
        const items = findings.filter((f) => f.section === section);
        if (!items.length) return null;
        const list = (
          <ul className="grid gap-3">
            {items.map((f) => (
              <li key={f.id} className="grid gap-1">
                <p>{section === "NEXT" || section === "TIMELINE" ? null : <span className={`me-2 inline-block rounded-md border px-1.5 text-xs font-semibold ${KIND_TONE[f.kind]}`}>{t(`report.kind.${f.kind}`)}</span>}{f.code === "RESULT" ? <Status value={f.values.verdict === "PASS" ? "PASSED" : "NEEDS_REVIEW"}>{text(f)}</Status> : text(f)}</p>
                {refs(f.evidence)}
              </li>
            ))}
          </ul>
        );
        // The timeline is long and stands on this page anyway.
        return section === "TIMELINE" ? <details key={section}><summary className="cursor-pointer font-bold">{t("report.section.TIMELINE")}</summary><div className="mt-3">{list}</div></details>
          : <section key={section} className="grid gap-3"><h3 className="font-bold">{t(`report.section.${section}`)}</h3>{list}</section>;
      })}
    </>
  );
}

/** A finding in words. The API sends codes only, so the same report can be read in every language. */
function useFinding(): (f: Finding) => string {
  const { t, code, date, number } = useI18n();
  return ({ code: what, values: v }) => {
    const is = (value: string | number | null | undefined): string => String(value ?? "");
    const words: Record<string, string> = {
      reason: code(what === "DECIDED" ? "why" : "reason", is(v.reason)), workflow: code("workflow", is(v.workflow)), version: is(v.version), status: code(what.startsWith("RECORDING") ? "recording" : "status", is(v.status)),
      at: v.at ? date(is(v.at), true) : "–", minutes: number(Math.max(1, Math.round(Number(v.seconds ?? 0) / 60))), seconds: v.seconds === null ? "–" : number(Number(v.seconds)),
      country: is(v.country), type: what === "HAPPENED" ? happened(is(v.type)) : code("document", is(v.type)), count: number(Number(v.count ?? 0)), step: code("step", is(v.step)), subject: v.subject ? code("subject", is(v.subject)) : code("step", is(v.step)),
      verdict: code("verdict", is(v.verdict)), engine: [v.engine, v.version].filter(Boolean).join(" "), code: v.code ? code("code", is(v.code)) : t("report.noReason"), field: code("field", is(v.field)), source: code("source", is(v.source)),
      part: v.part ? t(`report.part.${v.part as "CODE"}`) : "", mode: code(what.startsWith("RECORDING") ? "recordingMode" : "mode", is(v.mode)), kind: code("help", is(v.kind)), times: number(Number(v.times ?? 0)), tracks: number(Number(v.tracks ?? 0)), lines: number(Number(v.lines ?? 0)),
    };
    const sentence = t(`finding.${what as "RESULT"}`, words);
    return what === "RESULT" && v.score !== null ? `${sentence} ${t("finding.score", { score: number(Math.round(Number(v.score) * 100) / 100) })}` : sentence;
  };
  function happened(type: string): string {
    const status = type.split("verification.")[1];
    return status ? code("status", status === "started" ? "IN_PROGRESS" : status.toUpperCase()) : code("event", type);
  }
}

/** What a link leads to. */
function useRefName(c: Review): (r: Ref) => string {
  const { t, code } = useI18n();
  return ({ type, id }) => {
    if (type === "evidence") { const e = c.evidence.find((x) => x.id === id); return e ? code("kind", e.kind) : t("files"); }
    if (type === "result") { const r = c.results.find((x) => x.id === id); return r ? `${t("checks")}: ${code("step", r.step)}` : t("checks"); }
    if (type === "step") { const s = c.steps.find((x) => x.id === id); return s ? `${t("step")}: ${code("step", s.type)}` : t("steps"); }
    if (type === "field") { const f = c.document?.fields.find((x) => x.id === id); return f ? `${code("field", f.name)} (${code("source", f.source)})` : t("details"); }
    return t(`report.ref.${type as "event"}`);
  };
}
