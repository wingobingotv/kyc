"use client";
import { useMemo, useState, type ReactNode } from "react";
import { useApi } from "@kyc/ui/api";
import { LOCALE } from "@kyc/ui/language";
import { Button, Choice, Field, Notice, Select, Title } from "@kyc/ui/parts";
import { countries } from "@/countries";
import { useI18n } from "@/i18n";
import type { StepProps } from "@/types";
import { Problem } from "./Problem";
import { useStep } from "./useStep";

export function DocumentStep({ view, step, next }: StepProps): ReactNode {
  const api = useApi();
  const { t, code, language } = useI18n();
  const { busy, error, send } = useStep(next);
  const list = useMemo(() => countries(LOCALE[language]), [language]);
  // What the user told the AI officer comes first: it is newer than an earlier choice. Only what can be chosen here is taken from it.
  const told = step.suggested;
  const [country, setCountry] = useState(() => (list.some((c) => c.code === told?.country) ? told!.country! : view.document?.country ?? ""));
  const [type, setType] = useState(() => (view.documents.some((d) => d.type === told?.type) ? told!.type! : view.document?.type ?? ""));
  return (
    <>
      <Title>{t("document.title")}</Title>
      <Problem reason={step.problem} />
      {told ? <Notice>{t("document.told")}</Notice> : null}
      <Field label={t("document.country")}>
        {(props) => (
          <Select {...props} value={country} onChange={(e) => setCountry(e.target.value)}>
            <option value="" disabled>{t("document.choose")}</option>
            {list.map((c) => <option key={c.code} value={c.code}>{c.name}</option>)}
          </Select>
        )}
      </Field>
      <fieldset className="grid gap-3">
        <legend className="sr-only">{t("document.title")}</legend>
        {view.documents.map((d) => (
          <Choice key={d.type} type="radio" name="document" checked={type === d.type} onChange={() => setType(d.type)} title={code("document", d.type)} detail={t(d.back ? "document.both" : "document.one")} />
        ))}
      </fieldset>
      {error ? <Notice tone="bad">{error}</Notice> : null}
      <Button className="mt-auto" busy={busy} disabled={!country || !type} onClick={() => send(async () => { await api.post(`/me/steps/${step.id}/document`, { country, type }); })}>{t("continue")}</Button>
    </>
  );
}
