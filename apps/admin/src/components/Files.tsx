"use client";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useAction, useApi } from "@kyc/ui/api";
import { Button, DataTable, Dialog, Field, Input } from "@kyc/ui/parts";
import { useI18n } from "@/i18n";
import type { EvidenceItem } from "@/types";
import { Code, Failure } from "./load";

/** Pictures stay in this page's memory only, side by side so that they can be compared, and are gone when it is left. */
export function Files({ items }: { items: EvidenceItem[] }): ReactNode {
  const { t, code, date, number } = useI18n();
  const api = useApi();
  const { busy, failure, run } = useAction();
  const [reason, setReason] = useState(() => t("files.reason.default"));
  const [shown, setShown] = useState<{ item: EvidenceItem; url: string }[]>([]);
  const [large, setLarge] = useState<{ title: string; url: string } | null>(null);
  const urls = useRef<string[]>([]);
  useEffect(() => {
    const held = urls.current;
    return () => { for (const url of held.splice(0)) URL.revokeObjectURL(url); };
  }, []);

  const name = (item: EvidenceItem): string => code("kind", item.kind);
  const open = (wanted: EvidenceItem[]): void => run(async () => {
    for (const item of wanted) {
      if (shown.some((s) => s.item.id === item.id)) continue;
      const access = await api.post<{ url: string }>(`/evidence/${item.id}/access-token`, { reason: reason.trim() });
      const url = URL.createObjectURL(await api.image(access.url));
      urls.current.push(url);
      setShown((all) => [...all, { item, url }]);
    }
  });
  const current = items.filter((i) => !i.superseded && !i.deleted);
  const ready = reason.trim().length >= 5;

  if (items.length === 0) return <p className="text-soft">{t("files.empty")}</p>;
  return (
    <div className="grid gap-4">
      <div className="grid items-end gap-3 md:grid-cols-[1fr_auto]">
        <Field label={t("files.reason")} hint={t("files.reason.hint")}>{(p) => <Input {...p} value={reason} minLength={5} maxLength={200} onChange={(e) => setReason(e.target.value)} />}</Field>
        <Button busy={busy} disabled={!ready || current.length === 0} onClick={() => open(current)} className="md:mb-7">{t("files.openAll")}</Button>
      </div>
      <Failure failure={failure} />
      {shown.length ? (
        <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {shown.map(({ item, url }) => {
            const title = `${name(item)} · ${t("files.version")} ${number(item.version)}`;
            return (
              <li key={item.id}>
                {item.content_type.startsWith("video/") ? (
                  <figure className="overflow-hidden rounded-xl border border-line bg-raise">
                    <video src={url} controls playsInline aria-label={title} className="aspect-[4/3] w-full bg-black" />
                    <figcaption className="px-3 py-2 text-sm font-semibold">{title}</figcaption>
                  </figure>
                ) : <button type="button" onClick={() => setLarge({ title, url })} className="block w-full cursor-zoom-in overflow-hidden rounded-xl border border-line bg-raise text-start">
                  {/* A picture from memory: the image optimiser would need an address. */}
                  <span role="img" aria-label={title} className="block aspect-[4/3] bg-contain bg-center bg-no-repeat" style={{ backgroundImage: `url("${url}")` }} />
                  <span className="block px-3 py-2 text-sm font-semibold">{title}</span>
                </button>}
              </li>
            );
          })}
        </ul>
      ) : null}
      <DataTable
        caption={t("files")} rows={items} rowKey={(i) => i.id} rowId={(i) => i.id} empty={t("files.empty")}
        columns={[
          { key: "kind", header: t("files"), nowrap: true, cell: name },
          { key: "version", header: t("files.version"), align: "end", cell: (i) => number(i.version) },
          { key: "state", header: t("status"), nowrap: true, cell: (i) => t(i.deleted ? "files.deleted" : i.superseded ? "files.superseded" : "files.current") },
          { key: "at", header: t("files.received"), nowrap: true, cell: (i) => date(i.created_at, true) },
          { key: "hash", header: "SHA-256", nowrap: true, cell: (i) => <span title={i.sha256}><Code>{i.sha256.slice(0, 16)}…</Code></span> },
          { key: "open", header: t("actions"), headerHidden: true, align: "end", nowrap: true, cell: (i) => (i.deleted ? null : <Button kind="plain" small disabled={busy || !ready} aria-label={t("files.openThis", { name: name(i), version: number(i.version) })} onClick={() => open([i])}>{t("files.open")}</Button>) },
        ]}
      />
      {large ? (
        <Dialog wide title={large.title} close={t("close")} onClose={() => setLarge(null)}>
          <div role="img" aria-label={large.title} className="h-[72dvh] bg-contain bg-center bg-no-repeat" style={{ backgroundImage: `url("${large.url}")` }} />
        </Dialog>
      ) : null}
    </div>
  );
}
