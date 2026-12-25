"use client";
import { useEffect, type ReactNode } from "react";
import { Settings, Title } from "@kyc/ui/parts";
import { useI18n } from "@/i18n";
import { useSavedTheme } from "./Providers";

const MARK = { good: ["✓", "bg-main/12 text-main"], wait: ["…", "bg-main/12 text-main"], warn: ["!", "bg-warn/12 text-warn"], bad: ["×", "bg-bad/12 text-bad"] } as const;

export type StepState = "done" | "now" | "next";
interface FrameProps {
  platform?: string | undefined;
  /** Every step in its order, and the name of the one that is open. */
  progress?: { steps: StepState[]; label: string };
  /** Beside the step on a computer: the list of steps, where the assistant leaves room for it. */
  side?: ReactNode;
  /** The AI assistant: beside the step on a computer, above it on a phone. It may draw nothing. */
  assistant?: ReactNode;
  /** The assistant has something to show, so it gets its place. */
  beside?: boolean;
  /** The AI officer leads and has opened nothing: it has the page to itself, and `children` is the little that stays in reach below it. */
  alone?: boolean;
  children: ReactNode;
}

/** The frame of every page: a sheet over the whole screen on a phone, a card on a computer. */
export function Frame({ platform, progress, side, assistant, beside = false, alone = false, children }: FrameProps): ReactNode {
  const { t, language, setLanguage, number } = useI18n();
  const theme = useSavedTheme();
  useEffect(() => {
    document.title = platform ? `${t("app")} · ${platform}` : t("app");
  }, [t, platform]);
  const done = progress?.steps.filter((s) => s === "done").length ?? 0;
  const columns = beside ? "lg:grid-cols-[minmax(0,1fr)_25rem]" : side ? "lg:grid-cols-[minmax(0,1fr)_18rem]" : "";
  return (
    <div className="mx-auto flex min-h-dvh w-full max-w-6xl flex-col lg:px-8 lg:pb-10">
      <header className="flex items-center justify-between gap-3 px-4 py-3 lg:px-0 lg:py-5">
        <div className="flex min-w-0 items-center gap-3">
          <span aria-hidden className="brand grid size-10 shrink-0 place-items-center rounded-xl text-white">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="size-5.5">
              <path d="M12 3 5 5.5v6c0 4.2 2.9 7.6 7 9 4.1-1.4 7-4.8 7-9v-6L12 3Z" /><path d="m9 12 2.2 2.2L15.2 10" />
            </svg>
          </span>
          <p className="grid min-w-0 leading-tight">
            <span className="truncate font-bold">{platform ?? t("app")}</span>
            {platform ? <span className="truncate text-xs text-soft">{t("app")}</span> : null}
          </p>
        </div>
        <Settings language={language} setLanguage={setLanguage} theme={theme} labels={{ language: t("language"), light: t("light"), dark: t("dark") }} />
      </header>
      <div className={`flex flex-1 flex-col ${alone ? "lg:mx-auto lg:w-full lg:max-w-3xl" : `lg:grid lg:flex-none lg:items-start lg:gap-6 ${columns}`}`}>
        {/* On a phone this is no box of its own: the assistant comes first on the page, and its small bar can stay at the top of it.
            It is the same box whether the assistant is alone or not, so a session goes on as it is when something opens beside it. */}
        <div className={alone ? "contents" : "max-lg:contents lg:sticky lg:top-6 lg:col-start-2 lg:row-start-1 lg:flex lg:max-h-[calc(100dvh-3rem)] lg:flex-col lg:gap-6"}>
          {assistant}
          {side && !alone ? <aside className="hidden min-h-0 overflow-y-auto rounded-[1.75rem] border border-line/60 bg-card/70 p-6 backdrop-blur lg:block">{side}</aside> : null}
        </div>
        {alone ? <main className="grid grid-cols-2 gap-2 px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] lg:flex lg:justify-center lg:px-0 lg:pt-3 lg:pb-0">{children}</main> : (
        <div className={`sheet flex flex-1 flex-col rounded-t-[1.75rem] bg-card lg:col-start-1 lg:row-start-1 lg:rounded-[1.75rem] lg:border lg:border-line/60 ${beside || side ? "" : "lg:mx-auto lg:w-full lg:max-w-2xl"}`}>
          {progress ? (
            <div className="grid gap-2 px-5 pt-5 lg:px-10 lg:pt-8">
              <p className="flex items-baseline justify-between gap-3 text-sm">
                <span className="shrink-0 font-semibold text-main">{t("step.count", { position: number(progress.steps.indexOf("now") + 1), total: number(progress.steps.length) })}</span>
                <span className="truncate text-soft">{progress.label}</span>
              </p>
              <div
                role="progressbar" aria-label={t("steps")} aria-valuemin={0} aria-valuemax={progress.steps.length} aria-valuenow={done}
                aria-valuetext={t("progress", { done: number(done), total: number(progress.steps.length) })} className="flex gap-1"
              >
                {progress.steps.map((state, i) => <span key={i} className={`h-1.5 flex-1 rounded-full transition-colors ${state === "done" ? "bg-main" : state === "now" ? "bg-main/45" : "bg-line/70"}`} />)}
              </div>
            </div>
          ) : null}
          <main className="enter flex w-full flex-1 flex-col gap-4 px-5 pt-5 pb-[max(1.5rem,env(safe-area-inset-bottom))] lg:mx-auto lg:min-h-[32rem] lg:max-w-2xl lg:px-10 lg:py-8">{children}</main>
        </div>
        )}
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
  assistant?: ReactNode;
  beside?: boolean;
}

export function Screen({ platform, mark, title, text, children, actions, assistant, beside = false }: ScreenProps): ReactNode {
  const [sign, colour] = MARK[mark];
  return (
    <Frame platform={platform} assistant={assistant} beside={beside}>
      <div aria-hidden className={`mt-6 grid size-16 place-items-center rounded-2xl text-3xl font-bold ${colour}`}>{sign}</div>
      <Title>{title}</Title>
      {text ? <p className="text-soft">{text}</p> : null}
      {children}
      {actions ? <div className="mt-auto grid gap-2 pt-6">{actions}</div> : null}
    </Frame>
  );
}
