"use client";
import { useId, useState, type ReactNode } from "react";
import { useApi } from "@kyc/ui/api";
import { LOCALE, type Language } from "@kyc/ui/language";
import { Button, Choice, Field, Input, Notice, Select, Title } from "@kyc/ui/parts";
import { useI18n } from "@/i18n";
import type { Reading, StepProps } from "@/types";
import { Problem } from "./Problem";
import { useStep } from "./useStep";

type Calendar = "persian" | "gregorian";
interface Parts {
  day: string;
  month: string;
  year: string;
}
const filled = (d: Parts): boolean => Boolean(d.day && d.month && d.year);
/** As the document prints it: year first, with "/" or "-". */
const split = (date: string | undefined): Parts => {
  const [year = "", month = "", day = ""] = (date ?? "").split(/[/-]/);
  return { year, month: String(Number(month) || ""), day: String(Number(day) || "") };
};
const joined = (d: Parts): string => `${d.year}/${d.month}/${d.day}`;

/** From the browser. The 15th of twelve Gregorian months in a row, starting in April, falls once in every Persian month. */
function monthNames(language: Language, calendar: Calendar): string[] {
  const persian = calendar === "persian";
  const format = new Intl.DateTimeFormat(`${LOCALE[language]}-u-ca-${persian ? "persian" : "gregory"}`, { month: "long", timeZone: "UTC" });
  return Array.from({ length: 12 }, (_, i) => format.format(new Date(Date.UTC(2023, (persian ? 3 : 0) + i, 15))));
}

export function DetailsStep({ view, step, next }: StepProps): ReactNode {
  const api = useApi();
  const { t } = useI18n();
  const { busy, error, failure, send } = useStep(next);
  const iranianCard = view.document?.country === "IR" && view.document.type === "NATIONAL_ID";
  const read = view.reading;
  // What the user told the AI officer comes before what software read: the user has already said that this is right.
  const told = step.proposed;
  const first = { ...read, ...told };
  const [name, setName] = useState(first.full_name ?? "");
  const [number, setNumber] = useState(first.document_number ?? "");
  const [calendar, setCalendar] = useState<Calendar>(first.calendar ?? (iranianCard ? "persian" : "gregorian"));
  const [birth, setBirth] = useState(() => split(first.date_of_birth));
  const [expiry, setExpiry] = useState(() => split(first.expiry_date));
  // The officer fills in more while the form is open. Only what is new is put in, so nothing the user typed is lost.
  const [put, setPut] = useState<Reading | null>(told);
  if (told !== put && JSON.stringify(told) !== JSON.stringify(put)) {
    setPut(told);
    if (told?.full_name && told.full_name !== put?.full_name) setName(told.full_name);
    if (told?.document_number && told.document_number !== put?.document_number) setNumber(told.document_number);
    if (told?.calendar && told.calendar !== put?.calendar) setCalendar(told.calendar);
    if (told?.date_of_birth && told.date_of_birth !== put?.date_of_birth) setBirth(split(told.date_of_birth));
    if (told?.expiry_date && told.expiry_date !== put?.expiry_date) setExpiry(split(told.expiry_date));
  }

  const badDate = failure?.code === "DATE_INVALID";
  const wrong = (field: string): string | undefined => (badDate && failure.details.some((d) => d.field === field) ? t("error.DATE_INVALID") : undefined);
  const save = (): void => send(async () => {
    await api.post(`/me/steps/${step.id}/details`, {
      full_name: name, document_number: number, calendar, date_of_birth: joined(birth), ...(filled(expiry) ? { expiry_date: joined(expiry) } : {}),
    });
  });

  return (
    <form className="flex flex-1 flex-col gap-4" onSubmit={(e) => { e.preventDefault(); save(); }}>
      <Title>{t(read || told ? "details.check" : "details.title")}</Title>
      <p className="text-soft">{t(told ? "details.told" : read ? "details.read" : "details.text")}</p>
      <Problem reason={step.problem} />
      <Field label={t("details.name")}>
        {(p) => <Input {...p} required maxLength={200} autoComplete="name" dir="auto" value={name} onChange={(e) => setName(e.target.value)} />}
      </Field>
      <Field label={t(iranianCard ? "details.number.ir" : "details.number")}>
        {(p) => <Input {...p} required maxLength={64} autoComplete="off" dir="ltr" value={number} onChange={(e) => setNumber(e.target.value)} />}
      </Field>
      <fieldset>
        <legend className="mb-1.5 font-semibold">{t("details.calendar")}</legend>
        <div className="grid gap-2 sm:grid-cols-2">
          <Choice type="radio" name="calendar" checked={calendar === "persian"} onChange={() => setCalendar("persian")} title={t("details.persian")} />
          <Choice type="radio" name="calendar" checked={calendar === "gregorian"} onChange={() => setCalendar("gregorian")} title={t("details.gregorian")} />
        </div>
      </fieldset>
      <DateInput label={t("details.birth")} calendar={calendar} value={birth} onChange={setBirth} error={wrong("date_of_birth")} required />
      {/* Optional, but not half of it. */}
      <DateInput label={t("details.expiry")} hint={t("details.expiry.hint")} calendar={calendar} value={expiry} onChange={setExpiry} error={wrong("expiry_date")} required={Boolean(expiry.day || expiry.month || expiry.year)} />
      {error && !badDate ? <Notice tone="bad">{error}</Notice> : null}
      <Button className="mt-auto" type="submit" busy={busy}>{t("details.send")}</Button>
    </form>
  );
}

interface DateInputProps {
  label: string;
  hint?: string;
  calendar: Calendar;
  value: Parts;
  onChange: (value: Parts) => void;
  error: string | undefined;
  required: boolean;
}

function DateInput({ label, hint, calendar, value, onChange, error, required }: DateInputProps): ReactNode {
  const { t, language, number } = useI18n();
  const id = useId();
  const note = error ?? hint;
  const shared = { required, "aria-invalid": error ? true : undefined, "aria-describedby": note ? id : undefined } as const;
  return (
    <fieldset>
      <legend className="mb-1.5 font-semibold">{label}</legend>
      <div className="grid grid-cols-[1fr_1.6fr_1.2fr] gap-2">
        <Select {...shared} aria-label={t("details.day")} value={value.day} onChange={(e) => onChange({ ...value, day: e.target.value })}>
          <option value="">{t("details.day")}</option>
          {Array.from({ length: 31 }, (_, i) => <option key={i} value={i + 1}>{number(i + 1)}</option>)}
        </Select>
        <Select {...shared} aria-label={t("details.month")} value={value.month} onChange={(e) => onChange({ ...value, month: e.target.value })}>
          <option value="">{t("details.month")}</option>
          {monthNames(language, calendar).map((name, i) => <option key={i} value={i + 1}>{name}</option>)}
        </Select>
        <Input
          {...shared} aria-label={t("details.year")} placeholder={t("details.year")} inputMode="numeric" pattern="[0-9۰-۹٠-٩]{4}" maxLength={4} autoComplete="off"
          value={value.year} onChange={(e) => onChange({ ...value, year: e.target.value })}
        />
      </div>
      {note ? <p id={id} role={error ? "alert" : undefined} className={`mt-1.5 text-sm ${error ? "text-bad" : "text-soft"}`}>{note}</p> : null}
    </fieldset>
  );
}
