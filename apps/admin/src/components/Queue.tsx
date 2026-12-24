"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { ReactNode } from "react";
import { buttonClass, DataTable, Field, Select, Title } from "@kyc/ui/parts";
import { useI18n } from "@/i18n";
import type { Page, QueueItem } from "@/types";
import { Code, Failure, Status, useLoad } from "./load";
import { usePageTitle } from "./Shell";

const STATUSES = ["UNDER_REVIEW", "REQUIRED", "INVITED", "IN_PROGRESS", "SUBMITTED", "PROCESSING", "RESUBMISSION_REQUIRED", "TECHNICAL_ERROR", "APPROVED", "REJECTED", "EXPIRED", "CANCELLED"];

/** The filters live in the address, so going back from a case returns to the same list. */
export function Queue({ status, help, cursor }: { status: string; help: boolean; cursor: string }): ReactNode {
  const { t, code, date, number } = useI18n();
  const router = useRouter();
  usePageTitle(t("cases.title"));
  const address = (next: { status: string; help: boolean; cursor?: string }): string => `/?${new URLSearchParams({ status: next.status, ...(next.help ? { help: "true" } : {}), ...(next.cursor ? { cursor: next.cursor } : {}) })}`;
  const query = new URLSearchParams({ limit: "50", ...(STATUSES.includes(status) ? { status } : {}), ...(help ? { help: "true" } : {}), ...(cursor ? { cursor } : {}) });
  const { data, failure, reload } = useLoad<Page<QueueItem>>(`/admin/cases?${query}`);

  return (
    <>
      <div>
        <Title>{t("cases.title")}</Title>
        <p className="text-soft">{t("cases.order")}</p>
      </div>
      <div className="flex flex-wrap items-end gap-x-6 gap-y-3">
        <div className="w-60">
          <Field label={t("status")}>{(p) => (
            <Select {...p} value={STATUSES.includes(status) ? status : "ALL"} onChange={(e) => router.replace(address({ status: e.target.value, help }))}>
              {STATUSES.map((s) => <option key={s} value={s}>{code("status", s)}</option>)}
              <option value="ALL">{t("status.all")}</option>
            </Select>
          )}</Field>
        </div>
        <label className="flex min-h-12 cursor-pointer items-center gap-2">
          <input type="checkbox" checked={help} onChange={(e) => router.replace(address({ status: e.target.checked ? "ALL" : status, help: e.target.checked }))} className="size-5 accent-[var(--main)]" />
          {t("cases.help")}
        </label>
      </div>
      <Failure failure={failure} retry={reload} />
      {data ? (
        <DataTable
          caption={t("cases.title")} rows={data.items} rowKey={(r) => r.case_id} empty={t("cases.empty")}
          columns={[
            { key: "user", header: t("case.user"), cell: (r) => <Link href={`/cases/${r.case_id}`} className="font-semibold text-main underline underline-offset-4"><Code>{r.external_user_id}</Code></Link> },
            { key: "status", header: t("status"), nowrap: true, cell: (r) => <Status value={r.status}>{code("status", r.status)}</Status> },
            { key: "help", header: t("case.help"), align: "end", nowrap: true, cell: (r) => (r.help_requests ? <strong className="text-warn">{number(r.help_requests)}</strong> : <span className="text-soft">{t("case.none")}</span>) },
            { key: "reason", header: t("case.reason"), cell: (r) => code("reason", r.reason_code) },
            { key: "created", header: t("case.created"), nowrap: true, cell: (r) => date(r.created_at, true) },
            { key: "submitted", header: t("case.submitted"), nowrap: true, cell: (r) => (r.submitted_at ? date(r.submitted_at, true) : "–") },
            { key: "due", header: t("case.due"), nowrap: true, cell: (r) => (r.due_at ? date(r.due_at, true) : "–") },
          ]}
        />
      ) : failure ? null : <p role="status" className="text-soft">{t("loading")}</p>}
      {data?.next_cursor ? <Link href={address({ status, help, cursor: data.next_cursor })} className={`justify-self-start ${buttonClass("plain")}`}>{t("more")}</Link> : null}
    </>
  );
}
