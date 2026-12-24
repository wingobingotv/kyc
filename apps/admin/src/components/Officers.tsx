"use client";
import { useState, type FormEvent, type ReactNode } from "react";
import { useAction, useApi } from "@kyc/ui/api";
import { Button, Choice, DataTable, Dialog, Field, Input, Notice, Title } from "@kyc/ui/parts";
import { useI18n } from "@/i18n";
import { NumberField, OfferSelect } from "./forms";
import { Failure, Status, useLoad } from "./load";
import type { Service } from "./Services";
import { useMe, usePageTitle } from "./Shell";

const LANGUAGES = ["fa-IR", "ar", "en", "fr"] as const;
interface Voice { name: string; azure: string | null; elevenlabs: string | null; rate: number }
interface Definition { title: string; active: boolean; position: number; voices: Record<string, Voice>; workflows: string[]; avatar: string | null; manner: string }
export interface OfficerItem extends Definition { id: string; version: number }
const EMPTY: Definition = { title: "", active: true, position: 100, voices: {}, workflows: [], avatar: null, manner: "" };

export function Officers(): ReactNode {
  const { t } = useI18n();
  const { may } = useMe();
  usePageTitle(t("officers.title"));
  return may.settings ? <List /> : <Notice tone="warn">{t("error.FORBIDDEN")}</Notice>;
}

function List(): ReactNode {
  const { t, code, number } = useI18n();
  const { data, failure, reload } = useLoad<OfficerItem[]>("/admin/officers");
  const services = useLoad<Service[]>("/admin/providers");
  const rules = useLoad<{ workflows: string[] }>("/rules");
  const [open, setOpen] = useState<OfficerItem | "new" | null>(null);
  const ready = services.data && rules.data;
  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="max-w-3xl"><Title>{t("officers.title")}</Title><p className="text-soft">{t("officers.text")}</p></div>
        <Button disabled={!ready} onClick={() => setOpen("new")}>{t("officers.add")}</Button>
      </div>
      <Failure failure={failure ?? services.failure ?? rules.failure} retry={() => { reload(); services.reload(); rules.reload(); }} />
      {data ? (
        <DataTable
          caption={t("officers.title")} rows={data} rowKey={(o) => o.id} empty={t("officers.empty")}
          columns={[
            { key: "position", header: t("officer.position"), align: "end", cell: (o) => number(o.position) },
            { key: "title", header: t("officer.title"), cell: (o) => <bdi className="font-semibold">{o.title}</bdi> },
            { key: "state", header: t("status"), nowrap: true, cell: (o) => <Status value={o.active ? "PASSED" : "OFF"}>{t(o.active ? "officer.on" : "officer.off")}</Status> },
            { key: "names", header: t("officer.languages"), cell: (o) => <ul>{Object.entries(o.voices).map(([l, v]) => <li key={l}>{code("language", l)}: <bdi>{v.name}</bdi></li>)}</ul> },
            { key: "workflows", header: t("officer.workflows"), cell: (o) => (o.workflows.length ? o.workflows.map((w) => code("workflow", w)).join(t("comma")) : t("officer.workflows.all")) },
            { key: "do", header: t("actions"), headerHidden: true, align: "end", nowrap: true, cell: (o) => <Button kind="plain" small disabled={!ready} aria-label={`${t("change")}: ${o.title}`} onClick={() => setOpen(o)}>{t("change")}</Button> },
          ]}
        />
      ) : failure ? null : <p role="status" className="text-soft">{t("loading")}</p>}
      {open && services.data && rules.data ? (
        <Dialog wide title={open === "new" ? t("officers.add") : open.title} close={t("close")} onClose={() => setOpen(null)}>
          <Form saved={open === "new" ? null : open} services={services.data} workflows={rules.data.workflows} onSaved={() => { setOpen(null); reload(); }} />
        </Dialog>
      ) : null}
    </>
  );
}

function Form({ saved, services, workflows, onSaved }: { saved: OfficerItem | null; services: Service[]; workflows: string[]; onSaved: () => void }): ReactNode {
  const { t, code } = useI18n();
  const api = useApi();
  const { busy, failure, run } = useAction();
  const [form, setForm] = useState<Definition>(() => {
    if (!saved) return EMPTY;
    const { title, active, position, voices, workflows: only, avatar, manner } = saved;
    return { title, active, position, voices, workflows: only, avatar, manner };
  });
  const change = (part: Partial<Definition>): void => setForm((f) => ({ ...f, ...part }));
  const speaks = (language: string, voice: Voice | null): void => change({ voices: Object.fromEntries(LANGUAGES.flatMap((l) => { const v = l === language ? voice : form.voices[l]; return v ? [[l, v]] : []; })) });
  const offers = (name: string): Service["offers"] => services.find((s) => s.name === name)?.offers ?? {};
  const submit = (e: FormEvent): void => {
    e.preventDefault();
    run(async () => {
      await api.post(saved ? `/admin/officers/${saved.id}` : "/admin/officers", { ...(saved ? { expected_version: saved.version } : {}), ...form, title: form.title.trim(), manner: form.manner.trim() });
      onSaved();
    });
  };
  return (
    <form onSubmit={submit} className="grid gap-5 *:min-w-0">
      <div className="grid gap-4 sm:grid-cols-2 *:min-w-0">
        <Field label={t("officer.title")} hint={t("officer.title.hint")} error={failure?.details.some((d) => d.field === "title") ? t("officer.title.taken") : undefined}>{(p) => <Input {...p} dir="auto" required maxLength={80} value={form.title} onChange={(e) => change({ title: e.target.value })} />}</Field>
        <NumberField label={t("officer.position")} hint={t("officer.position.hint")} min={1} max={1000} value={form.position} onChange={(position) => change({ position })} />
      </div>
      <Choice type="checkbox" name="active" checked={form.active} onChange={(active) => change({ active })} title={t("officer.active")} detail={t("officer.active.detail")} />
      <fieldset className="grid gap-3">
        <legend className="mb-1.5 font-semibold">{t("officer.languages")}</legend>
        {LANGUAGES.map((l) => {
          const v = form.voices[l];
          const of = (service: string): { id: string; name: string }[] => (offers(service).voices ?? []).filter((o) => !o.language || o.language === l.slice(0, 2));
          return (
            <div key={l} className="grid gap-3 rounded-xl border border-line p-4">
              <label className="flex items-center gap-3 font-semibold"><input type="checkbox" name={`speaks-${l}`} checked={Boolean(v)} onChange={(e) => speaks(l, e.target.checked ? { name: "", azure: null, elevenlabs: null, rate: 1 } : null)} className="size-5 accent-[var(--main)]" />{code("language", l)}</label>
              {v ? (
                <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4 *:min-w-0">
                  <Field label={t("officer.name")} hint={t("officer.name.hint")}>{(p) => <Input {...p} dir="auto" lang={l} required maxLength={40} value={v.name} onChange={(e) => speaks(l, { ...v, name: e.target.value })} />}</Field>
                  <OfferSelect label={t("officer.voice", { service: "Azure" })} none={t("services.asServer")} value={v.azure} options={of("azure")} onChange={(azure) => speaks(l, { ...v, azure })} />
                  <OfferSelect label={t("officer.voice", { service: "ElevenLabs" })} none={t("services.asServer")} value={v.elevenlabs} options={of("elevenlabs")} onChange={(elevenlabs) => speaks(l, { ...v, elevenlabs })} />
                  <NumberField label={t("officer.rate")} hint={t("officer.rate.hint")} min={0.7} max={1.3} step={0.05} value={v.rate} onChange={(rate) => speaks(l, { ...v, rate })} />
                </div>
              ) : null}
            </div>
          );
        })}
      </fieldset>
      <fieldset className="grid gap-2">
        <legend className="mb-1.5 font-semibold">{t("officer.workflows")}</legend>
        <p className="text-sm text-soft">{t("officer.workflows.hint")}</p>
        {workflows.map((w) => <Choice key={w} type="checkbox" name={w} checked={form.workflows.includes(w)} onChange={(on) => change({ workflows: on ? [...form.workflows, w] : form.workflows.filter((x) => x !== w) })} title={code("workflow", w)} />)}
      </fieldset>
      <OfferSelect label={t("officer.avatar")} hint={t("officer.avatar.hint")} none={t("services.asServer")} value={form.avatar} options={offers("liveavatar").avatars ?? []} onChange={(avatar) => change({ avatar })} />
      <Field label={t("officer.manner")} hint={t("officer.manner.hint")}>{(p) => <textarea {...p} dir="auto" rows={3} maxLength={600} value={form.manner} onChange={(e) => change({ manner: e.target.value })} className="w-full rounded-xl border border-line bg-card p-3" />}</Field>
      <Failure failure={failure} />
      <Button type="submit" busy={busy} disabled={!Object.keys(form.voices).length} className="justify-self-start">{t("settings.save")}</Button>
    </form>
  );
}
