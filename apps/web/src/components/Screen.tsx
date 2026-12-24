"use client";
import { useEffect, type ReactNode } from "react";
import { Settings, Title } from "@kyc/ui/parts";
import { useI18n } from "@/i18n";
import { useSavedTheme } from "./Providers";

const MARK = { good: ["✓", "text-main"], wait: ["…", "text-main"], warn: ["!", "text-warn"], bad: ["×", "text-bad"] } as const;

interface FrameProps {
  platform?: string | undefined;
  progress?: { done: number; total: number };
  side?: ReactNode;
  children: ReactNode;
}

/** The frame of every page: the whole screen on a phone, a card on a computer. */
export function Frame({ platform, progress, side, children }: FrameProps): ReactNode {
  const { t, language, setLanguage, number } = useI18n();
  const theme = useSavedTheme();
  useEffect(() => {
    document.title = platform ? `${t("app")} · ${platform}` : t("app");
  }, [t, platform]);
  return (
    <div className="mx-auto flex min-h-dvh max-w-5xl flex-col lg:justify-center lg:p-8">
      <div className="flex flex-1 flex-col bg-card lg:flex-none lg:rounded-3xl lg:border lg:border-line">
        <header className="flex items-center justify-between gap-3 px-5 py-4">
          <p className="min-w-0 truncate font-bold">{platform ?? t("app")}</p>
          <Settings language={language} setLanguage={setLanguage} theme={theme} labels={{ language: t("language"), light: t("light"), dark: t("dark") }} />
        </header>
        {progress ? (
          <div
            role="progressbar" aria-label={t("steps")} aria-valuemin={0} aria-valuemax={progress.total} aria-valuenow={progress.done}
            aria-valuetext={t("progress", { done: number(progress.done), total: number(progress.total) })} className="mx-5 h-1.5 overflow-hidden rounded-full bg-line"
          >
            <div className="h-full rounded-full bg-main transition-[width]" style={{ width: `${(progress.done / progress.total) * 100}%` }} />
          </div>
        ) : null}
        <div className={`flex flex-1 flex-col ${side ? "lg:grid lg:grid-cols-[1fr_17rem]" : ""}`}>
          <main className="flex w-full flex-1 flex-col gap-4 px-5 pt-5 pb-[max(1.5rem,env(safe-area-inset-bottom))] lg:mx-auto lg:min-h-[34rem] lg:max-w-2xl lg:p-8">{children}</main>
          {side ? <aside className="hidden border-s border-line p-6 lg:block">{side}</aside> : null}
        </div>
      </div>
    </div>
  );
}

interface ScreenProps {
  platform?: string;
  mark: keyof typeof MARK;
  title: string;
  text?: string;
  children?: ReactNode;
  actions?: ReactNode;
}

export function Screen({ platform, mark, title, text, children, actions }: ScreenProps): ReactNode {
  const [sign, colour] = MARK[mark];
  return (
    <Frame platform={platform}>
      <div aria-hidden className={`mt-8 grid size-16 place-items-center rounded-full border-2 border-current text-3xl font-bold ${colour}`}>{sign}</div>
      <Title>{title}</Title>
      {text ? <p className="text-soft">{text}</p> : null}
      {children}
      {actions ? <div className="mt-auto grid gap-2 pt-6">{actions}</div> : null}
    </Frame>
  );
}
