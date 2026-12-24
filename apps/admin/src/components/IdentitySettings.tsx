"use client";
import { useState, type FormEvent, type ReactNode } from "react";
import { useAction, useApi } from "@kyc/ui/api";
import { Button, Choice, DataTable, Field, Input, Notice, Select, Title } from "@kyc/ui/parts";
import { useI18n } from "@/i18n";
import { Code, Failure, useLoad } from "./load";
import { useMe, usePageTitle } from "./Shell";

const LANGUAGES = ["fa-IR", "ar", "en", "fr"] as const;
type Templates = Record<(typeof LANGUAGES)[number], string>;
export interface DeclarationSettings {
  required: boolean;
  max_seconds: number;
  templates: Templates;
  default_templates: Templates;
  workflows: { workflow_id: string; required: boolean | null }[];
}
export interface SpeechSettings {
  declarations: "own" | "elevenlabs";
  calls_first: "azure" | "elevenlabs" | null;
  elevenlabs_permission: string | null;
  elevenlabs_keep_nothing: boolean;
  /** Whether the server is set up for it. */
  ready: { own: boolean; elevenlabs: boolean };
}

/** What a platform's own administrators decide about the declaration, and about who turns speech into text. */
export function IdentitySettings(): ReactNode {
  const { t } = useI18n();
  const { may } = useMe();
  usePageTitle(t("settings.title"));
  if (!may.settings) return <Notice tone="warn">{t("error.FORBIDDEN")}</Notice>;
  return (
    <>
      <Title>{t("settings.title")}</Title>
      <Loaded<DeclarationSettings> path="/admin/settings/declaration">{(saved) => <DeclarationForm saved={saved} />}</Loaded>
      <Loaded<SpeechSettings> path="/admin/settings/speech">{(saved) => <SpeechForm saved={saved} />}</Loaded>
    </>
  );
}

function Loaded<T>({ path, children }: { path: string; children: (data: T) => ReactNode }): ReactNode {
  const { t } = useI18n();
  const { data, failure, reload } = useLoad<T>(path);
  if (!data) return failure ? <Failure failure={failure} retry={reload} /> : <p role="status" className="text-soft">{t("loading")}</p>;
  return children(data);
}

const FORM = "grid gap-5 rounded-2xl border border-line bg-card p-5 *:min-w-0";

function DeclarationForm({ saved }: { saved: DeclarationSettings }): ReactNode {
  const { t, code, number } = useI18n();
  const api = useApi();
  const { busy, failure, run } = useAction();
  const [form, setForm] = useState(saved);
  const [done, setDone] = useState(false);
  const change = (part: Partial<DeclarationSettings>): void => {
    setDone(false);
    setForm((all) => ({ ...all, ...part }));
  };
  const submit = (e: FormEvent): void => {
    e.preventDefault();
    setDone(false);
    run(async () => {
      const { required, max_seconds, templates, workflows } = form;
      setForm(await api.post<DeclarationSettings>("/admin/settings/declaration", { required, max_seconds, templates, workflows }));
      setDone(true);
    });
  };
  const wrong = (language: string): string | undefined => {
    const rule = failure?.details.find((d) => d.field === `templates.${language}`)?.rule;
    return typeof rule === "string" ? code("template", rule) : undefined;
  };
  return (
    <form onSubmit={submit} className={FORM}>
      <h2 className="text-lg font-bold">{t("declaration.title")}</h2>
      <p className="text-soft">{t("declaration.text")}</p>
      <Choice type="checkbox" name="required" checked={form.required} onChange={(required) => change({ required })} title={t("declaration.required")} detail={t("declaration.required.detail")} />
      <DataTable
        caption={t("declaration.workflows")} rows={form.workflows} rowKey={(w) => w.workflow_id} empty="–"
        columns={[
          { key: "workflow", header: t("declaration.workflow"), cell: (w) => <Code>{w.workflow_id}</Code> },
          { key: "required", header: t("declaration.title"), cell: (w) => (
            <Select
              aria-label={`${t("declaration.title")}: ${w.workflow_id}`} value={w.required === null ? "" : String(w.required)}
              onChange={(e) => change({ workflows: form.workflows.map((x) => (x === w ? { ...w, required: e.target.value ? e.target.value === "true" : null } : x)) })}
            >
              <option value="">{t("declaration.asPlatform")}</option>
              <option value="true">{t("declaration.on")}</option>
              <option value="false">{t("declaration.off")}</option>
            </Select>
          ) },
        ]}
      />
      <Field label={t("declaration.seconds")} hint={t("declaration.seconds.hint", { min: number(10), max: number(30) })}>{(p) => <Input {...p} type="number" min={10} max={30} required value={form.max_seconds} onChange={(e) => change({ max_seconds: e.target.valueAsNumber || 0 })} className="max-w-40" />}</Field>
      <fieldset className="grid gap-4">
        <legend className="mb-1.5 font-semibold">{t("declaration.sentence")}</legend>
        <p className="text-sm text-soft">{t("declaration.sentence.hint", { places: "{name} {platform} {code}" })}</p>
        {LANGUAGES.map((language) => (
          <div key={language} className="grid gap-2">
            <Field label={t(`language.${language}`)} error={wrong(language)}>{(p) => (
              <textarea
                {...p} dir={language === "fa-IR" || language === "ar" ? "rtl" : "ltr"} lang={language} rows={3} minLength={40} maxLength={400} required value={form.templates[language]}
                onChange={(e) => change({ templates: { ...form.templates, [language]: e.target.value } })} className="w-full rounded-xl border border-line bg-card p-3"
              />
            )}</Field>
            {form.templates[language] === form.default_templates[language] ? null : <Button kind="plain" small className="justify-self-start" onClick={() => change({ templates: { ...form.templates, [language]: form.default_templates[language] } })}>{t("declaration.original")}</Button>}
          </div>
        ))}
      </fieldset>
      <Failure failure={failure} />
      {done ? <p role="status" className="font-semibold text-main">{t("settings.saved")}</p> : null}
      <Button type="submit" busy={busy} className="justify-self-start">{t("settings.save")}</Button>
    </form>
  );
}

function SpeechForm({ saved }: { saved: SpeechSettings }): ReactNode {
  const { t } = useI18n();
  const api = useApi();
  const { busy, failure, run } = useAction();
  const [form, setForm] = useState(saved);
  const [done, setDone] = useState(false);
  const change = (part: Partial<SpeechSettings>): void => {
    setDone(false);
    setForm((all) => ({ ...all, ...part }));
  };
  const outside = form.declarations === "elevenlabs" || form.calls_first === "elevenlabs";
  const submit = (e: FormEvent): void => {
    e.preventDefault();
    setDone(false);
    run(async () => {
      const { declarations, calls_first, elevenlabs_keep_nothing } = form;
      setForm(await api.post<SpeechSettings>("/admin/settings/speech", { declarations, calls_first, elevenlabs_keep_nothing, elevenlabs_permission: form.elevenlabs_permission?.trim() || null }));
      setDone(true);
    });
  };
  return (
    <form onSubmit={submit} className={FORM}>
      <h2 className="text-lg font-bold">{t("speech.title")}</h2>
      <fieldset className="grid gap-2">
        <legend className="mb-1.5 font-semibold">{t("speech.declarations")}</legend>
        <Choice type="radio" name="declarations" checked={form.declarations === "own"} onChange={() => change({ declarations: "own" })} title={t("speech.own")} detail={t("speech.own.detail")} />
        <Choice type="radio" name="declarations" checked={form.declarations === "elevenlabs"} onChange={() => change({ declarations: "elevenlabs" })} title="ElevenLabs" detail={t("speech.elevenlabs.detail")} />
        {form.ready[form.declarations] ? null : <Notice tone="warn">{t("speech.notReady")}</Notice>}
      </fieldset>
      <fieldset className="grid gap-2">
        <legend className="mb-1.5 font-semibold">{t("speech.calls")}</legend>
        <p className="text-sm text-soft">{t("speech.calls.hint")}</p>
        <Choice type="radio" name="calls" checked={form.calls_first === null} onChange={() => change({ calls_first: null })} title={t("speech.calls.server")} />
        <Choice type="radio" name="calls" checked={form.calls_first === "elevenlabs"} onChange={() => change({ calls_first: "elevenlabs" })} title="ElevenLabs" />
        <Choice type="radio" name="calls" checked={form.calls_first === "azure"} onChange={() => change({ calls_first: "azure" })} title="Microsoft Azure" />
      </fieldset>
      {outside ? <Notice tone="warn">{t("speech.check")}</Notice> : null}
      <Field label={t("speech.permission")} hint={t("speech.permission.hint")}>{(p) => <Input {...p} dir="auto" minLength={5} maxLength={200} required={outside} value={form.elevenlabs_permission ?? ""} onChange={(e) => change({ elevenlabs_permission: e.target.value })} />}</Field>
      <Choice type="checkbox" name="keep" checked={form.elevenlabs_keep_nothing} onChange={(elevenlabs_keep_nothing) => change({ elevenlabs_keep_nothing })} title={t("speech.keep")} detail={t("speech.keep.detail")} />
      <Failure failure={failure} />
      {done ? <p role="status" className="font-semibold text-main">{t("settings.saved")}</p> : null}
      <Button type="submit" busy={busy} className="justify-self-start">{t("settings.save")}</Button>
    </form>
  );
}
