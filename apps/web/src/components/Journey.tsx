"use client";
import { useCallback, useEffect, useState, type ComponentType, type ReactNode } from "react";
import { asFailure, useApi, type ApiFailure } from "@kyc/ui/api";
import { Button, buttonClass } from "@kyc/ui/parts";
import { useI18n } from "@/i18n";
import type { StepProps, Verification } from "@/types";
import { CallBar } from "./CallBar";
import { DeclarationStep } from "./DeclarationStep";
import { DetailsStep } from "./DetailsStep";
import { DeviceStep } from "./DeviceStep";
import { DocumentStep } from "./DocumentStep";
import { Help } from "./Help";
import { MovementStep } from "./MovementStep";
import { PhotoStep } from "./PhotoStep";
import { Frame, Screen } from "./Screen";
import { useCall } from "./useCall";
import { WelcomeStep } from "./WelcomeStep";

const STEPS: Record<string, ComponentType<StepProps>> = {
  WELCOME: WelcomeStep,
  DEVICE_CHECK: DeviceStep,
  DOCUMENT_SELECTION: DocumentStep,
  DOCUMENT_FRONT: PhotoStep,
  DOCUMENT_BACK: PhotoStep,
  DOCUMENT_ANALYSIS: DetailsStep,
  ACTIVE_LIVENESS: MovementStep,
  PASSIVE_LIVENESS: PhotoStep,
  VIDEO_DECLARATION: DeclarationStep,
};
/** The user's own camera is on in these. */
const FILMING: unknown[] = [PhotoStep, MovementStep, DeclarationStep];
/** Only the platform's name and sign-in page, so that an ended session can still say where to go. */
const KEEP = "kyc_platform";
const FINAL = ["APPROVED", "REJECTED"];

export function Journey(): ReactNode {
  const api = useApi();
  const { t, suggest } = useI18n();
  const [view, setView] = useState<Verification | null>(null);
  const [failure, setFailure] = useState<ApiFailure | null>(null);
  const call = useCall();

  const refresh = useCallback((): Promise<void> => api.get<Verification>("/me/verification").then(
    (found) => {
      sessionStorage.setItem(KEEP, JSON.stringify({ name: found.platform.name, login_url: found.platform.login_url }));
      suggest(found.language);
      setView(found);
      setFailure(null);
    },
    (err: unknown) => setFailure(asFailure(err)),
  ), [api, suggest]);
  useEffect(() => { void refresh(); }, [refresh]);
  // What the user was shown about recording is out of date. The next question has the new text.
  const outdated = call.note === "changed";
  useEffect(() => { if (outdated) void refresh(); }, [outdated, refresh]);

  // While others are at work the page keeps itself up to date.
  const every = view?.current_step?.checking ? 3000 : view !== null && !view.current_step && !FINAL.includes(view.status) ? 20_000 : null;
  useEffect(() => {
    if (!every) return;
    const timer = setInterval(() => { if (!document.hidden) void refresh(); }, every);
    return () => clearInterval(timer);
  }, [every, refresh]);

  if (failure?.status === 401) return <Expired />;
  if (!view) {
    if (!failure) return <Frame><p role="status" className="text-soft">{t("loading")}</p></Frame>;
    return <Screen mark="bad" title={t(failure.code === "NETWORK" ? "error.NETWORK" : "error.other")} actions={<Button onClick={() => void refresh()}>{t("tryAgain")}</Button>} />;
  }

  const { platform, current_step: step } = view;
  const Step = step ? STEPS[step.type] : undefined;
  if (step && Step) {
    return (
      <Frame platform={platform.name} progress={{ done: view.steps.filter((s) => s.done).length, total: view.steps.length }} side={<StepList view={view} current={step.id} />}>
        <CallBar call={call} offered={view.call_available} video={view.call_video} recording={view.call_recording} camera={FILMING.includes(Step)} />
        <Step key={step.id} view={view} step={step} next={refresh} call={call} />
        <Help platform={platform} />
      </Frame>
    );
  }

  const back = (main: boolean): ReactNode => <a className={buttonClass(main ? "main" : "plain")} href={platform.return_url}>{t("returnTo", { platform: platform.name })}</a>;
  const names = { platform: platform.name };
  if (view.status === "APPROVED") return <Screen platform={platform.name} mark="good" title={t("approved.title")} text={t("approved.text", names)} actions={back(true)} />;
  if (view.status === "REJECTED") {
    return <Screen platform={platform.name} mark="bad" title={t("rejected.title")} text={t("rejected.text")} actions={<><a className={buttonClass()} href={platform.support_url}>{t("contactSupport")}</a>{back(false)}</>} />;
  }
  if (view.status === "RESUBMISSION_REQUIRED") {
    return <Screen platform={platform.name} mark="warn" title={t("again.title")} text={t("again.text")} actions={<a className={buttonClass()} href={platform.login_url}>{t("signInAt", names)}</a>} />;
  }
  return (
    <Screen platform={platform.name} mark="wait" title={t("sent.title")} text={t("sent.text", names)} actions={<>{back(true)}<Help platform={platform} /></>}>
      {/* The officer still says goodbye after the last step. */}
      {call.phase === "off" ? null : <CallBar call={call} offered={false} video={view.call_video} recording={null} camera={false} />}
      <dl className="rounded-xl bg-raise px-4 py-3">
        <dt className="text-sm text-soft">{t("sent.reference")}</dt>
        <dd className="font-mono text-sm break-all"><bdi dir="ltr">{view.case_id}</bdi></dd>
      </dl>
    </Screen>
  );
}

function StepList({ view, current }: { view: Verification; current: string }): ReactNode {
  const { t, code } = useI18n();
  return (
    <nav aria-label={t("steps")} className="grid gap-3">
      <h2 className="font-bold">{t("steps")}</h2>
      <ol className="grid gap-2">
        {view.steps.map((s) => (
          <li key={s.id} aria-current={s.id === current ? "step" : undefined} className={`flex justify-between gap-2 rounded-xl border px-3 py-2.5 text-sm ${s.id === current ? "border-main font-semibold" : "border-line text-soft"}`}>
            <span>{code("step", s.type)}</span>
            <span className="whitespace-nowrap">{t(s.done ? "step.done" : s.id === current ? "step.now" : "step.next")}</span>
          </li>
        ))}
      </ol>
    </nav>
  );
}

function Expired(): ReactNode {
  const { t } = useI18n();
  const saved = JSON.parse(sessionStorage.getItem(KEEP) ?? "null") as { name: string; login_url: string } | null;
  if (!saved) return <Screen mark="warn" title={t("expired.title")} text={t("expired.unknown")} />;
  const names = { platform: saved.name };
  return <Screen platform={saved.name} mark="warn" title={t("expired.title")} text={t("expired.text", names)} actions={<a className={buttonClass()} href={saved.login_url}>{t("signInAt", names)}</a>} />;
}
