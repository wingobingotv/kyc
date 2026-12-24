"use client";
import type { ReactNode } from "react";
import { DataTable } from "@kyc/ui/parts";
import { useI18n } from "@/i18n";
import type { CheckResult, SpokenDeclaration } from "@/types";
import { Code, Status } from "./load";

/** What the software found, newest first. A number is always shown with the engine and the limits it was measured with. */
export function Results({ items }: { items: CheckResult[] }): ReactNode {
  const { t, code, date, number } = useI18n();
  const rows = items.map((r, i) => ({ ...r, key: String(i) })).reverse();
  return (
    <div className="grid gap-3">
      <p className="text-sm text-soft">{t("checks.text")}</p>
      <DataTable
        caption={t("checks")} rows={rows} rowKey={(r) => r.key} rowId={(r) => r.id} empty={t("checks.empty")}
        columns={[
          { key: "what", header: t("step"), cell: (r) => <>{code("step", r.step)}{r.subject ? <><br /><span className="text-sm text-soft">{code("subject", r.subject)}</span></> : null}</> },
          { key: "verdict", header: t("checks.result"), nowrap: true, cell: (r) => <Status value={r.verdict === "FAIL" ? "RETRY" : r.verdict === "PASS" ? "PASSED" : r.verdict}>{code("verdict", r.verdict)}</Status> },
          { key: "score", header: t("checks.score"), align: "end", nowrap: true, cell: (r) => (r.score === null ? "–" : number(Math.round(r.score * 100) / 100)) },
          { key: "codes", header: t("note"), cell: (r) => r.codes.map((c) => code("code", c)).join(" · ") || "–" },
          { key: "quality", header: t("checks.quality"), cell: (r) => (r.quality ? Object.entries(r.quality).map(([name, value]) => `${code("quality", name)} ${number(Math.round(value * 100) / 100)}`).join(" · ") : "–") },
          { key: "engine", header: t("checks.engine"), cell: (r) => <Code>{[r.engine, r.engine_version, r.model_version, r.threshold_version].filter(Boolean).join(" · ")}</Code> },
          { key: "at", header: t("time"), nowrap: true, cell: (r) => date(r.at, true) },
        ]}
      />
    </div>
  );
}

/** The sentence beside what was heard. The video itself is among the files. */
export function Declarations({ items }: { items: SpokenDeclaration[] }): ReactNode {
  const { t, date, number } = useI18n();
  const heard = (value: boolean | null): ReactNode => <strong className={value ? "text-main" : "text-warn"}>{t(value === null ? "spoken.unknown" : value ? "spoken.yes" : "spoken.no")}</strong>;
  return (
    <ol className="grid gap-4">
      {[...items].reverse().map((d) => (
        <li key={d.id} id={d.id} tabIndex={-1} className="grid gap-3 rounded-xl border border-line p-4">
          <p className="text-sm text-soft">{date(d.received_at, true)}{d.seconds ? ` · ${t("spoken.seconds", { seconds: number(Math.round(d.seconds)) })}` : null}{d.checked_at ? null : ` · ${t("spoken.waiting")}`}</p>
          <div className="grid gap-4 md:grid-cols-2">
            <div><h3 className="font-semibold">{t("spoken.text")}</h3><p dir="auto" lang={d.language}>{d.text ?? t("files.deleted")}</p></div>
            <div>
              <h3 className="font-semibold">{t("spoken.heard")}</h3>
              <p dir="auto" lang={d.language}>{d.heard ?? "–"}</p>
              {d.heard_by ? <p className="mt-1 text-sm text-soft"><Code>{d.heard_by}</Code>{d.confidence === null ? null : ` · ${t("spoken.confidence", { percent: number(Math.round(d.confidence * 100)) })}`}</p> : null}
            </div>
          </div>
          <p className="flex flex-wrap gap-x-6 gap-y-1">
            <span>{t("spoken.code")}: {heard(d.code_heard)}</span>
            <span>{t("spoken.name")}: {heard(d.name_heard)}</span>
            <span>{t("spoken.sentence")}: {heard(d.sentence_heard)}</span>
          </p>
        </li>
      ))}
    </ol>
  );
}
