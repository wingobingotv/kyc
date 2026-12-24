"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type ReactNode } from "react";
import { Button, buttonClass, DataTable, Title } from "@kyc/ui/parts";
import { useI18n } from "@/i18n";
import type { Page, QueueItem } from "@/types";
import { toQuery, type CaseFilter } from "./caseFilter";
import { CaseFilters } from "./CaseFilters";
import { Code, Failure, Status, useLoad } from "./load";
import { NewCase } from "./NewCase";
import { useMe, usePageTitle } from "./Shell";

/** The filters live in the address, so going back from a case returns to the same list. */
export function Queue({ filter, cursor }: { filter: CaseFilter; cursor: string }): ReactNode {
  const { t, code, date, number } = useI18n();
  const router = useRouter();
  const { may } = useMe();
  const [asking, setAsking] = useState(false);
  usePageTitle(t("cases.title"));
  // No status in the address means: what is waiting for a decision. "ALL" has to be said.
  const address = (next: CaseFilter, at?: string): string => `/?${new URLSearchParams(Object.entries({ ...next, status: next.status ?? "ALL", ...(at ? { cursor: at } : {}) }).filter((e): e is [string, string] => Boolean(e[1])))}`;
  const { data, failure, reload } = useLoad<Page<QueueItem>>(`/admin/cases?${new URLSearchParams({ limit: "50", ...toQuery(filter), ...(cursor ? { cursor } : {}) })}`);

  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <Title>{t("cases.title")}</Title>
          <p className="text-soft">{t("cases.order")}</p>
        </div>
        {may.operate ? <Button onClick={() => setAsking(true)}>{t("request.title")}</Button> : null}
      </div>
      {asking ? <NewCase onClose={() => setAsking(false)} /> : null}
      <CaseFilters value={filter} onChange={(next) => router.replace(address(next))} status />
      <Failure failure={failure} retry={reload} />
      {data ? (
        <DataTable
          caption={t("cases.title")} rows={data.items} rowKey={(r) => r.case_id} empty={t("cases.empty")}
          columns={[
            { key: "user", header: t("case.user"), cell: (r) => <Link href={`/cases/${r.case_id}`} className="font-semibold text-main underline underline-offset-4"><Code>{r.external_user_id}</Code></Link> },
            { key: "status", header: t("status"), nowrap: true, cell: (r) => <><Status value={r.status}>{code("status", r.status)}</Status>{r.escalated ? <><br /><strong className="text-warn">{t("case.escalated")}</strong></> : null}</> },
            { key: "priority", header: t("request.priority"), nowrap: true, cell: (r) => (r.priority === "HIGH" ? <strong className="text-warn">{code("priority", r.priority)}</strong> : code("priority", r.priority)) },
            { key: "reviewer", header: t("case.reviewer"), cell: (r) => (r.assigned_to ? <bdi>{r.assigned_to}</bdi> : <span className="text-soft">{t("filter.nobody")}</span>) },
            { key: "help", header: t("case.help"), align: "end", nowrap: true, cell: (r) => (r.help_requests ? <strong className="text-warn">{number(r.help_requests)}</strong> : <span className="text-soft">{t("case.none")}</span>) },
            { key: "reason", header: t("case.reason"), cell: (r) => code("reason", r.reason_code) },
            { key: "created", header: t("case.created"), nowrap: true, cell: (r) => date(r.created_at, true) },
            { key: "submitted", header: t("case.submitted"), nowrap: true, cell: (r) => (r.submitted_at ? date(r.submitted_at, true) : "–") },
            { key: "due", header: t("case.due"), nowrap: true, cell: (r) => (r.due_at ? date(r.due_at, true) : "–") },
          ]}
        />
      ) : failure ? null : <p role="status" className="text-soft">{t("loading")}</p>}
      {data?.next_cursor ? <Link href={address(filter, data.next_cursor)} className={`justify-self-start ${buttonClass("plain")}`}>{t("more")}</Link> : null}
    </>
  );
}
