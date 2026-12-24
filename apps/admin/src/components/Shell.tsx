"use client";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { createContext, useContext, useEffect, type ReactNode } from "react";
import { useAction, useApi } from "@kyc/ui/api";
import { Button, Settings } from "@kyc/ui/parts";
import { useI18n } from "@/i18n";
import type { Me } from "@/types";
import { Failure, useLoad } from "./load";
import { useSavedTheme } from "./Providers";

const MeContext = createContext<Me | null>(null);
export function useMe(): Me {
  const me = useContext(MeContext);
  if (!me) throw new Error("Shell is missing");
  return me;
}

/** Every page behind the sign-in. Hiding a button is a courtesy; the API checks the role each time. */
export function Shell({ children }: { children: ReactNode }): ReactNode {
  const { t, code, language, setLanguage } = useI18n();
  const theme = useSavedTheme();
  const api = useApi();
  const router = useRouter();
  const path = usePathname();
  const { data: me, failure, reload } = useLoad<Me>("/admin/me");
  const leaving = useAction();
  const signedOut = failure?.status === 401;
  useEffect(() => { if (signedOut) router.replace("/sign-in"); }, [signedOut, router]);

  if (!me) return <main className="mx-auto grid min-h-dvh max-w-md content-center p-5">{failure && !signedOut ? <Failure failure={failure} retry={reload} /> : <p role="status" className="text-center text-soft">{t("loading")}</p>}</main>;

  const link = (href: string, label: string, here: boolean): ReactNode => (
    <Link href={href} aria-current={here ? "page" : undefined} className={`rounded-lg px-3 py-2 font-semibold ${here ? "bg-raise text-main" : "text-soft hover:text-ink"}`}>{label}</Link>
  );
  return (
    <div className="mx-auto grid max-w-7xl gap-6 p-4 lg:p-6">
      <header className="flex flex-wrap items-center gap-x-6 gap-y-3 rounded-2xl border border-line bg-card px-4 py-3">
        <p className="font-bold">{t("app")} · <bdi>{me.platform}</bdi></p>
        <nav aria-label={t("nav")} className="flex flex-wrap gap-1">
          {link("/", t("nav.cases"), path === "/" || path.startsWith("/cases"))}
          {link("/overview", t("nav.overview"), path === "/overview")}
          {me.may.operate ? link("/signals", t("nav.signals"), path === "/signals") : null}
          {me.may.operate ? link("/rules", t("nav.rules"), path === "/rules") : null}
          {me.may.operate ? link("/deliveries", t("nav.deliveries"), path === "/deliveries") : null}
          {me.may.settings ? link("/officers", t("officers.title"), path === "/officers") : null}
          {me.may.settings ? link("/costs", t("costs.title"), path === "/costs") : null}
          {me.may.settings ? link("/staff", t("staff.title"), path === "/staff") : null}
          {me.may.audit ? link("/audit", t("auditLog.title"), path === "/audit") : null}
          {me.may.settings ? link("/settings", t("nav.settings"), path.startsWith("/settings")) : null}
        </nav>
        <div className="ms-auto flex flex-wrap items-center gap-3">
          <p className="text-sm"><bdi>{me.name}</bdi> <span className="text-soft">({code("role", me.role)})</span></p>
          <Settings language={language} setLanguage={setLanguage} theme={theme} labels={{ language: t("language"), light: t("light"), dark: t("dark") }} />
          <Button kind="plain" small busy={leaving.busy} onClick={() => leaving.run(async () => { await api.post("/admin/sign-out"); router.replace("/sign-in"); })}>{t("signOut")}</Button>
        </div>
      </header>
      <Failure failure={leaving.failure} />
      <main className="grid gap-5"><MeContext value={me}>{children}</MeContext></main>
    </div>
  );
}

export function usePageTitle(title: string): void {
  const { t } = useI18n();
  useEffect(() => { document.title = `${title} · ${t("app")}`; }, [title, t]);
}
