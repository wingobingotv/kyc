"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { ReactNode } from "react";
import { Title } from "@kyc/ui/parts";
import { useI18n } from "@/i18n";
import { STATUSES, toQuery, type CaseFilter } from "./caseFilter";
import { CaseFilters } from "./CaseFilters";
import { Failure, useLoad } from "./load";
import { usePageTitle } from "./Shell";

export interface Numbers {
  total: number;
  by_status: Record<string, number>;
  active_sessions: number;
  escalated: number;
  help_waiting: number;
  submitted: number;
  median_seconds_to_submit: number | null;
  median_seconds_to_decide: number | null;
  calls: { chat: number; voice: number; video: number; seconds: number; face_seconds: number; failed: number };
  recordings: { complete: number; partial: number; failed: number };
}

/** Whole units only: nobody plans with seconds of a waiting time. */
export function useDuration(): (seconds: number | null) => string {
  const { t, number } = useI18n();
  return (seconds) => {
    if (seconds === null) return "–";
    const minutes = Math.round(seconds / 60);
    if (minutes < 1) return t("time.under");
    if (minutes < 120) return t("time.minutes", { n: number(minutes) });
    if (minutes < 48 * 60) return t("time.hours", { n: number(Math.round(minutes / 60)) });
    return t("time.days", { n: number(Math.round(minutes / 1440)) });
  };
}

export function Overview({ filter }: { filter: CaseFilter }): ReactNode {
  const { t, code, number } = useI18n();
  const router = useRouter();
  const duration = useDuration();
  usePageTitle(t("overview.title"));
  const plain = { ...filter, status: undefined };
  const { data, failure, reload } = useLoad<Numbers>(`/admin/overview?${new URLSearchParams(toQuery(plain))}`);
  const search = (more: CaseFilter): string => new URLSearchParams(Object.entries({ ...plain, ...more }).filter((e): e is [string, string] => Boolean(e[1]))).toString();
  const figure = (label: string, value: string, more?: { href?: string; warn?: boolean; detail?: string }): ReactNode => (
    <div key={label} className="rounded-2xl border border-line bg-card p-4">
      <dt className="text-sm text-soft">{label}</dt>
      <dd className={`text-2xl font-bold ${more?.warn ? "text-warn" : ""}`}>{more?.href ? <Link href={more.href} className="underline underline-offset-4">{value}</Link> : value}</dd>
      {more?.detail ? <dd className="text-sm text-soft">{more.detail}</dd> : null}
    </div>
  );
  const group = (title: string, items: ReactNode[]): ReactNode => (
    <section className="grid gap-3"><h2 className="text-lg font-bold">{title}</h2><dl className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6 *:min-w-0">{items}</dl></section>
  );
  return (
    <>
      <div>
        <Title>{t("overview.title")}</Title>
        <p className="text-soft">{filter.from || filter.to ? t("overview.text") : t("overview.all")}</p>
      </div>
      <CaseFilters value={plain} onChange={(next) => router.replace(`/overview?${new URLSearchParams(Object.entries(next).filter((e): e is [string, string] => Boolean(e[1])))}`)} status={false} />
      <Failure failure={failure} retry={reload} />
      {data ? (
        <>
          {group(t("overview.now"), [
            figure(t("overview.total"), number(data.total), { href: `/?${search({ status: "ALL" })}` }),
            figure(t("overview.help"), number(data.help_waiting), { href: `/?${search({ status: "ALL", help: "true" })}`, warn: data.help_waiting > 0 }),
            figure(t("case.escalated"), number(data.escalated), { href: `/?${search({ status: "ALL", escalated: "true" })}`, warn: data.escalated > 0 }),
            figure(t("overview.sessions"), number(data.active_sessions)),
            figure(t("overview.submitted"), data.total ? t("percent", { n: number(Math.round((100 * data.submitted) / data.total)) }) : "–", { detail: t("overview.of", { n: number(data.submitted), all: number(data.total) }) }),
            figure(t("overview.toSubmit"), duration(data.median_seconds_to_submit), { detail: t("overview.median") }),
            figure(t("overview.toDecide"), duration(data.median_seconds_to_decide), { detail: t("overview.median") }),
          ])}
          {group(t("overview.status"), STATUSES.map((s) => figure(code("status", s), number(data.by_status[s] ?? 0), { href: `/?${search({ status: s })}` })))}
          {group(t("overview.calls"), [
            figure(code("mode", "chat"), number(data.calls.chat)), figure(code("mode", "voice"), number(data.calls.voice)), figure(code("mode", "video"), number(data.calls.video)),
            figure(t("overview.callTime"), duration(data.calls.seconds || null)), figure(t("overview.faceTime"), duration(data.calls.face_seconds || null)),
            figure(t("overview.callsFailed"), number(data.calls.failed), { warn: data.calls.failed > 0 }),
            figure(t("overview.recordingsFailed"), number(data.recordings.failed + data.recordings.partial), { warn: data.recordings.failed + data.recordings.partial > 0, detail: t("overview.of", { n: number(data.recordings.failed + data.recordings.partial), all: number(data.recordings.complete + data.recordings.failed + data.recordings.partial) }) }),
          ])}
        </>
      ) : failure ? null : <p role="status" className="text-soft">{t("loading")}</p>}
    </>
  );
}
