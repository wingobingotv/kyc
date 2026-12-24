"use client";
import type { ReactNode } from "react";
import { useApi } from "@kyc/ui/api";
import { Choice, Field, Input, Notice, Select, Title } from "@kyc/ui/parts";
import { LANGUAGE_NAMES } from "@kyc/ui/language";
import { useI18n } from "@/i18n";
import { FORM, Loaded, SettingsTabs, useSettings } from "./forms";
import { useMe, usePageTitle } from "./Shell";

export interface ReportSettingsData { writer: "own" | "outside" | "none"; outside_permission: string | null; language: string; ready: { own: boolean; outside: boolean; model: string | null } }

export function ReportSettings(): ReactNode {
  const { t } = useI18n();
  const { may } = useMe();
  usePageTitle(t("report.settings"));
  if (!may.settings) return <Notice tone="warn">{t("error.FORBIDDEN")}</Notice>;
  return (
    <>
      <Title>{t("report.settings")}</Title>
      <SettingsTabs />
      <Loaded<ReportSettingsData> path="/admin/settings/reports">{(saved) => <Form saved={saved} />}</Loaded>
    </>
  );
}

function Form({ saved }: { saved: ReportSettingsData }): ReactNode {
  const { t } = useI18n();
  const api = useApi();
  const { form, change, submit, end } = useSettings(saved, ({ writer, outside_permission, language }) => api.post<ReportSettingsData>("/admin/settings/reports", { writer, language, outside_permission: outside_permission?.trim() || null }));
  return (
    <form onSubmit={submit} className={FORM}>
      <p className="text-soft">{t("report.settings.text")}</p>
      <fieldset className="grid gap-2">
        <legend className="mb-1.5 font-semibold">{t("report.writer")}</legend>
        {(["own", "outside", "none"] as const).map((w) => <Choice key={w} type="radio" name="writer" checked={form.writer === w} onChange={() => change({ writer: w })} title={t(`report.writer.${w}`)} detail={t(`report.writer.${w}.detail`)} />)}
      </fieldset>
      {form.writer !== "none" && !form.ready[form.writer] ? <Notice tone="warn">{t("report.writer.notReady")}</Notice> : null}
      {form.writer === "outside" ? <Field label={t("report.permission")} hint={t("report.permission.hint")}>{(p) => <Input {...p} dir="auto" required minLength={5} maxLength={200} value={form.outside_permission ?? ""} onChange={(e) => change({ outside_permission: e.target.value })} />}</Field> : null}
      <Field label={t("report.language")} hint={t("report.language.hint")}>{(p) => (
        <Select {...p} value={form.language} onChange={(e) => change({ language: e.target.value })} className="max-w-60">{Object.entries(LANGUAGE_NAMES).map(([id, name]) => <option key={id} value={id}>{name}</option>)}</Select>
      )}</Field>
      {end}
    </form>
  );
}
