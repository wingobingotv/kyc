"use client";
import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { useAction, useApi } from "@kyc/ui/api";
import { Button, Field, Input, Notice, Settings, Title } from "@kyc/ui/parts";
import { useI18n } from "@/i18n";
import { Failure } from "./load";
import { useSavedTheme } from "./Providers";

const DIGITS = "۰۱۲۳۴۵۶۷۸۹٠١٢٣٤٥٦٧٨٩";
/** A Persian or Arabic keyboard types other digits than the code check expects. */
const asciiDigits = (s: string): string => s.replace(/[۰-۹٠-٩]/g, (d) => String(DIGITS.indexOf(d) % 10)).replace(/\D/g, "");

export function SignIn(): ReactNode {
  const { t, language, setLanguage } = useI18n();
  const theme = useSavedTheme();
  const api = useApi();
  const router = useRouter();
  const { busy, failure, run } = useAction();
  const [form, setForm] = useState({ email: "", password: "", code: "" });
  useEffect(() => { document.title = `${t("signIn")} · ${t("app")}`; }, [t]);

  const submit = (e: FormEvent): void => {
    e.preventDefault();
    run(async () => {
      await api.post("/admin/sign-in", { ...form, email: form.email.trim() });
      router.replace("/");
    });
  };
  return (
    <main className="mx-auto grid min-h-dvh max-w-md content-center gap-5 p-5">
      <div className="flex items-center justify-between gap-3">
        <p className="font-bold">{t("app")}</p>
        <Settings language={language} setLanguage={setLanguage} theme={theme} labels={{ language: t("language"), light: t("light"), dark: t("dark") }} />
      </div>
      {/* POST and no address: before the script has loaded, a press must not put the password in the address bar. */}
      <form method="post" onSubmit={submit} className="grid gap-4 rounded-2xl border border-line bg-card p-6">
        <Title focus={false}>{t("signIn")}</Title>
        {failure?.code === "SIGN_IN_FAILED" ? <Notice tone="bad">{t("signIn.failed")}</Notice> : <Failure failure={failure} />}
        <Field label={t("email")}>{(p) => <Input {...p} type="email" dir="ltr" autoComplete="username" required value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />}</Field>
        <Field label={t("password")}>{(p) => <Input {...p} type="password" dir="ltr" autoComplete="current-password" required value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} />}</Field>
        <Field label={t("code")}>{(p) => <Input {...p} dir="ltr" inputMode="numeric" autoComplete="one-time-code" required minLength={6} maxLength={6} value={form.code} onChange={(e) => setForm({ ...form, code: asciiDigits(e.target.value) })} />}</Field>
        <Button type="submit" busy={busy}>{t("signIn")}</Button>
      </form>
    </main>
  );
}
