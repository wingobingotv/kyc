"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState, type FormEvent, type ReactNode } from "react";
import { useAction, type ApiFailure } from "@kyc/ui/api";
import { Button, Field, Input, Select } from "@kyc/ui/parts";
import { useI18n } from "@/i18n";
import { Failure, useLoad } from "./load";

export const FORM = "grid gap-5 rounded-2xl border border-line bg-card p-5 *:min-w-0";

export function Loaded<T>({ path, children }: { path: string; children: (data: T, reload: () => void) => ReactNode }): ReactNode {
  const { t } = useI18n();
  const { data, failure, reload } = useLoad<T>(path);
  if (!data) return failure ? <Failure failure={failure} retry={reload} /> : <p role="status" className="text-soft">{t("loading")}</p>;
  return children(data, reload);
}

interface Saving<T> { form: T; change: (part: Partial<T>) => void; submit: (e: FormEvent) => void; failure: ApiFailure | null; end: ReactNode }
/** Settings that are saved as a whole. `send` answers with what is stored now. `end`: the failure, "saved" and the button. */
export function useSettings<T extends object>(saved: T, send: (form: T) => Promise<T>): Saving<T> {
  const { t } = useI18n();
  const { busy, failure, run } = useAction();
  const [form, setForm] = useState(saved);
  const [done, setDone] = useState(false);
  return {
    form, failure,
    change: (part) => { setDone(false); setForm((all) => ({ ...all, ...part })); },
    submit: (e) => {
      e.preventDefault();
      setDone(false);
      run(async () => { setForm(await send(form)); setDone(true); });
    },
    end: (
      <>
        <Failure failure={failure} />
        {done ? <p role="status" className="font-semibold text-main">{t("settings.saved")}</p> : null}
        <Button type="submit" busy={busy} className="justify-self-start">{t("settings.save")}</Button>
      </>
    ),
  };
}

export function NumberField({ label, hint, value, min, max, step, onChange }: { label: string; hint?: string; value: number; min: number; max: number; step?: number; onChange: (n: number) => void }): ReactNode {
  return <Field label={label} {...(hint ? { hint } : {})}>{(p) => <Input {...p} type="number" required min={min} max={max} step={step ?? 1} value={value} onChange={(e) => onChange(e.target.valueAsNumber || 0)} className="max-w-40" />}</Field>;
}

export interface Option { id: string; name: string }
/** A choice from what a service offers. What is chosen now stays in the list, even when the service no longer names it. */
export function OfferSelect({ label, hint, none, value, options, onChange }: { label: string; hint?: string; none: string; value: string | null; options: Option[]; onChange: (id: string | null) => void }): ReactNode {
  return (
    <Field label={label} {...(hint ? { hint } : {})}>{(p) => (
      <Select {...p} value={value ?? ""} onChange={(e) => onChange(e.target.value || null)}>
        <option value="">{none}</option>
        {value && !options.some((o) => o.id === value) ? <option value={value}>{value}</option> : null}
        {options.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
      </Select>
    )}</Field>
  );
}

const TABS = [["/settings", "settings.title"], ["/settings/calls", "calls.title"], ["/settings/services", "services.title"], ["/settings/reports", "report.settings"]] as const;
export function SettingsTabs(): ReactNode {
  const { t } = useI18n();
  const path = usePathname();
  return (
    <nav aria-label={t("nav.settings")} className="flex flex-wrap gap-1 border-b border-line pb-2">
      {TABS.map(([href, label]) => <Link key={href} href={href} aria-current={path === href ? "page" : undefined} className={`rounded-lg px-3 py-2 font-semibold ${path === href ? "bg-raise text-main" : "text-soft hover:text-ink"}`}>{t(label)}</Link>)}
    </nav>
  );
}
