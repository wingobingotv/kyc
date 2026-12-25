"use client";
import { useCallback, useEffect, useState, type ComponentType, type ReactNode } from "react";
import { asFailure, useApi, type ApiFailure } from "@kyc/ui/api";
import { Button, buttonClass } from "@kyc/ui/parts";
import { useI18n } from "@/i18n";
import type { StepProps, Verification } from "@/types";
import { Assistant, assistantShown } from "./Assistant";
import { DeclarationStep } from "./DeclarationStep";
import { DetailsStep } from "./DetailsStep";
import { DeviceStep } from "./DeviceStep";
import { DocumentStep } from "./DocumentStep";
import { Help, REACH } from "./Help";
import { MovementStep } from "./MovementStep";
import { PhotoStep } from "./PhotoStep";
import { Frame, Screen, type StepState } from "./Screen";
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
/** The user's own camera is shown in these, and the assistant makes room for it. */
const FILMING: unknown[] = [PhotoStep, MovementStep, DeclarationStep];
/** These open the user's camera. A phone gives it to one user at a time, and a computer gives a second one the picture size of the first. */
const CAMERA: unknown[] = [DeviceStep, ...FILMING];
/** What the assistant has to know about the step it stands beside. */
export const cameraIn = (type: string): { filming: boolean; taken: boolean } => ({ filming: FILMING.includes(STEPS[type]), taken: CAMERA.includes(STEPS[type]) });
/** Only the platform's name and sign-in page, so that an ended session can still say where to go. */
const KEEP = "kyc_platform";
const FINAL = ["APPROVED", "REJECTED"];

export function Journey(): ReactNode {
  const api = useApi();
  const { t, code, suggest } = useI18n();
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
  // While a session runs, the AI officer leads: the page shows of a step only what the officer has opened.
  const led = call.phase !== "off";
  // At the start, when a session begins or ends, and when the server says through the session that something has changed.
  const { changed } = call;
  useEffect(() => { void refresh(); }, [refresh, led, changed]);
  // What the user was shown about recording is out of date. The next question has the new text.
  const outdated = call.note === "changed";
  useEffect(() => { if (outdated) void refresh(); }, [outdated, refresh]);

  // While others are at work the page keeps itself up to date. What the officer opens is told at once; asking now and then is for a message that got lost.
  const every = view?.current_step?.checking ? 3000 : view?.current_step && led ? 5000 : view !== null && !view.current_step && !FINAL.includes(view.status) ? 20_000 : null;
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
    const state = (s: Verification["steps"][number]): StepState => (s.id === step.id ? "now" : s.done ? "done" : "next");
    const shown = !led || step.opened;
    return (
      <Frame
        // The officer says how far the user is. Without a session, the bar and the list of steps do.
        platform={platform.name} {...(led ? {} : { progress: { steps: view.steps.map(state), label: code("step", step.type) } })}
        side={led ? null : <StepList view={view} current={step.id} />} alone={!shown}
        assistant={<Assistant call={call} offer={view.call} caseId={view.case_id} {...cameraIn(shown ? step.type : "")} alone={!shown} opened={led && shown} />} beside={assistantShown(call, view.call)}
      >
        {/* What the user told the officer about the document is part of the key: told again, it is filled in again. */}
        {shown ? <Step key={`${step.id} ${step.suggested?.type ?? ""} ${step.suggested?.country ?? ""}`} view={view} step={step} next={refresh} call={call} led={led} /> : null}
        <Help platform={platform} small={!shown} />
        {/* Nothing is lost by it: the steps are then shown here, one after the other. */}
        {shown ? null : <Button kind="plain" small className={REACH} onClick={call.end}>{t("privacy.without")}</Button>}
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
    <Screen
      platform={platform.name} mark="wait" title={t("sent.title")} text={t("sent.text", names)} actions={<>{back(true)}<Help platform={platform} /></>}
      // The officer still says goodbye after the last step.
      assistant={call.phase === "off" ? null : <Assistant call={call} offer={null} caseId={view.case_id} filming={false} taken={false} />} beside={call.phase !== "off"}
    >
      <dl className="rounded-xl bg-raise px-4 py-3">
        <dt className="text-sm text-soft">{t("sent.reference")}</dt>
        <dd className="font-mono text-sm break-all"><bdi dir="ltr">{view.case_id}</bdi></dd>
      </dl>
    </Screen>
  );
}

function StepList({ view, current }: { view: Verification; current: string }): ReactNode {
  const { t, code, number } = useI18n();
  return (
    <nav aria-label={t("steps")} className="grid gap-4">
      <h2 className="font-bold">{t("steps")}</h2>
      <ol className="grid">
        {view.steps.map((s, i) => {
          const now = s.id === current;
          return (
            <li key={s.id} aria-current={now ? "step" : undefined} className="relative flex gap-3 pb-5 text-sm last:pb-0">
              {i + 1 < view.steps.length ? <span aria-hidden className={`absolute start-3 top-6 bottom-0 w-px -translate-x-1/2 rtl:translate-x-1/2 ${s.done ? "bg-main" : "bg-line"}`} /> : null}
              <span aria-hidden className={`grid size-6 shrink-0 place-items-center rounded-full text-xs font-bold ${s.done && !now ? "bg-main text-on-main" : now ? "bg-card text-main ring-2 ring-main" : "border border-line bg-card text-soft"}`}>{s.done && !now ? "✓" : number(i + 1)}</span>
              <span className="grid leading-tight">
                <span className={now ? "font-semibold" : s.done ? "" : "text-soft"}>{code("step", s.type)}</span>
                <span className={`text-xs ${now ? "text-main" : "text-soft"}`}>{t(now ? "step.now" : s.done ? "step.done" : "step.next")}</span>
              </span>
            </li>
          );
        })}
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
