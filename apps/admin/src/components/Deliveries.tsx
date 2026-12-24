"use client";
import Link from "next/link";
import type { ReactNode } from "react";
import { useAction, useApi } from "@kyc/ui/api";
import { Button, DataTable, Title } from "@kyc/ui/parts";
import { useI18n } from "@/i18n";
import type { Delivery } from "@/types";
import { Code, Failure, Status, useLoad } from "./load";
import { usePageTitle } from "./Shell";

export function Deliveries(): ReactNode {
  const { t, code, date, number } = useI18n();
  const api = useApi();
  const { data, failure, reload } = useLoad<Delivery[]>("/admin/webhook-deliveries");
  const { busy, failure: refused, run } = useAction();
  usePageTitle(t("deliveries.title"));
  return (
    <>
      <div>
        <Title>{t("deliveries.title")}</Title>
        <p className="text-soft">{t("deliveries.text")}</p>
      </div>
      <Failure failure={failure} retry={reload} />
      <Failure failure={refused} />
      {data ? (
        <DataTable
          caption={t("deliveries.title")} rows={data} rowKey={(d) => d.id} empty={t("deliveries.empty")}
          columns={[
            { key: "at", header: t("time"), nowrap: true, cell: (d) => date(d.created_at, true) },
            { key: "type", header: t("deliveries.event"), cell: (d) => <><Code>{d.type}</Code><br /><Link href={`/cases/${d.case_id}`} className="text-main underline underline-offset-4"><Code>{d.case_id}</Code></Link></> },
            { key: "status", header: t("status"), nowrap: true, cell: (d) => <Status value={d.status}>{code("delivery", d.status)}</Status> },
            { key: "attempts", header: t("attempts"), align: "end", cell: (d) => number(d.attempts) },
            { key: "answer", header: t("deliveries.answer"), cell: (d) => (d.last_status_code || d.last_error ? <Code>{[d.last_status_code, d.last_error].filter(Boolean).join(" · ")}</Code> : "–") },
            { key: "again", header: t("actions"), headerHidden: true, align: "end", nowrap: true, cell: (d) => (d.status === "SENT" || d.status === "DEAD" ? <Button kind="plain" small busy={busy} aria-label={t("deliveries.againThis", { id: d.id })} onClick={() => run(async () => { await api.post(`/admin/webhook-deliveries/${d.id}/redeliver`); reload(); })}>{t("deliveries.again")}</Button> : null) },
          ]}
        />
      ) : failure ? null : <p role="status" className="text-soft">{t("loading")}</p>}
    </>
  );
}
