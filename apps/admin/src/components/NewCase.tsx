"use client";
import { useRouter } from "next/navigation";
import { useState, type FormEvent, type ReactNode } from "react";
import { useAction, useApi } from "@kyc/ui/api";
import { Button, Dialog, Field, Input, Select } from "@kyc/ui/parts";
import { useI18n } from "@/i18n";
import type { CaseSummary } from "@/types";
import { Failure, useLoad } from "./load";
import { newRequest, RequestFields, type RequestFieldsValue } from "./RequestFields";

const LANGUAGES = ["fa-IR", "ar", "en", "fr"] as const;

/** Asks one user for a verification. If the user has an open case, that one is shown instead of a second. */
export function NewCase({ onClose }: { onClose: () => void }): ReactNode {
  const { t } = useI18n();
  const { data, failure } = useLoad<{ workflows: string[] }>("/rules");
  return (
    <Dialog title={t("request.title")} close={t("close")} onClose={onClose} wide>
      {data ? <Form workflows={data.workflows} /> : failure ? <Failure failure={failure} /> : <p role="status" className="text-soft">{t("loading")}</p>}
    </Dialog>
  );
}

function Form({ workflows }: { workflows: string[] }): ReactNode {
  const { t } = useI18n();
  const api = useApi();
  const router = useRouter();
  const { busy, failure, run } = useAction();
  const [value, setValue] = useState<RequestFieldsValue>(newRequest(workflows[0]));
  const [who, setWho] = useState({ user: "", email: "", language: "fa-IR", day: "" });
  const submit = (e: FormEvent): void => {
    e.preventDefault();
    run(async () => {
      const { redirect_after_login, restriction_level, send_email, ...rest } = value;
      const made = await api.post<CaseSummary>("/verification-cases", {
        ...rest, external_user_id: who.user.trim(), language: who.language, ...(who.day ? { due_at: new Date(`${who.day}T23:59:59`).toISOString() } : {}), ...(who.email.trim() ? { contact: { email: who.email.trim() } } : {}),
        notification_policy: { send_email }, external_account_policy: { redirect_after_login, restriction_level },
      });
      router.push(`/cases/${made.case_id}`);
    });
  };
  return (
    <form onSubmit={submit} className="grid gap-4">
      <p>{t("request.text")}</p>
      <div className="grid gap-4 sm:grid-cols-2 *:min-w-0">
        <Field label={t("request.user")} hint={t("request.user.hint")}>{(p) => <Input {...p} dir="ltr" required maxLength={128} value={who.user} onChange={(e) => setWho({ ...who, user: e.target.value })} />}</Field>
        <Field label={t("email")} hint={t("request.address.hint")}>{(p) => <Input {...p} dir="ltr" type="email" maxLength={254} value={who.email} onChange={(e) => setWho({ ...who, email: e.target.value })} />}</Field>
        <Field label={t("request.language")}>{(p) => <Select {...p} value={who.language} onChange={(e) => setWho({ ...who, language: e.target.value })}>{LANGUAGES.map((l) => <option key={l} value={l}>{t(`language.${l}`)}</option>)}</Select>}</Field>
        <Field label={t("case.due")} hint={t("request.due.hint")}>{(p) => <Input {...p} type="date" value={who.day} onChange={(e) => setWho({ ...who, day: e.target.value })} />}</Field>
      </div>
      <RequestFields value={value} workflows={workflows} onChange={setValue} />
      <Failure failure={failure} />
      <Button type="submit" busy={busy}>{t("request.title")}</Button>
    </form>
  );
}
