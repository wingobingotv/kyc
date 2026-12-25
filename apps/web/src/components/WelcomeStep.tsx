"use client";
import { useState, type ReactNode } from "react";
import { useApi } from "@kyc/ui/api";
import { Button, Choice, Notice, Title } from "@kyc/ui/parts";
import { useI18n } from "@/i18n";
import type { StepProps } from "@/types";
import { AssistantTerms } from "./Assistant";
import { useStep } from "./useStep";

/** What to have at hand, each with its sign. */
const NEEDS = [
  ["document", <><rect x="3" y="5" width="18" height="14" rx="2.5" /><circle cx="8.5" cy="11" r="2" /><path d="M5.5 16c.6-1.4 1.7-2 3-2s2.4.6 3 2M14 10h4M14 13.5h4" /></>],
  ["camera", <><path d="M4 8.5A2.5 2.5 0 0 1 6.5 6H8l1.5-2h5L16 6h1.5A2.5 2.5 0 0 1 20 8.5v8a2.5 2.5 0 0 1-2.5 2.5h-11A2.5 2.5 0 0 1 4 16.5v-8Z" /><circle cx="12" cy="12.5" r="3.2" /></>],
  ["light", <><circle cx="12" cy="12" r="4" /><path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4" /></>],
] as const;

export function WelcomeStep({ view, step, next }: StepProps): ReactNode {
  const api = useApi();
  const { t, date, number, language } = useI18n();
  const { busy, error, send } = useStep(next);
  const [reading, setReading] = useState(false);
  // Nothing is ticked in advance: a consent has to be given, not left in place.
  const [privacy, setPrivacy] = useState(false);
  const [face, setFace] = useState(false);
  const platform = view.platform.name;

  if (!reading) {
    return (
      <>
        <Title key="welcome">{t("welcome.title")}</Title>
        <p className="text-soft">{t("welcome.text", { platform })}</p>
        <div className="rounded-2xl bg-raise px-4 py-3.5">
          <p className="text-sm text-soft">{t("welcome.account", { platform })}</p>
          <p className="font-semibold break-all"><bdi>{view.account}</bdi></p>
          <p className="mt-1 text-sm text-warn">{t("welcome.notYou")}</p>
        </div>
        <div className="grid gap-2.5">
          <h2 className="font-semibold">{t("welcome.need")}</h2>
          <ul className="grid gap-2">
            {NEEDS.map(([name, sign]) => (
              <li key={name} className="flex items-center gap-3.5 rounded-2xl border border-line/70 px-3.5 py-3">
                <span aria-hidden className="grid size-10 shrink-0 place-items-center rounded-xl bg-main/12 text-main">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="size-5.5">{sign}</svg>
                </span>
                <span>{t(`welcome.need.${name}`)}</span>
              </li>
            ))}
          </ul>
        </div>
        {view.due_at ? <p><span className="text-soft">{t("welcome.due")}</span> <strong>{date(view.due_at)}</strong></p> : null}
        <Button className="mt-auto" onClick={() => setReading(true)}>{t("welcome.start")}</Button>
      </>
    );
  }

  // What the platform asked for starts by itself after this screen. So what it does with the user's words is read here, and agreed to or not.
  const offer = view.call;
  // The record keeps the language in which the text was read.
  const save = (assistant: boolean): void => send(async () => {
    await api.post(`/me/steps/${step.id}/consents`, { privacy, biometric: face, assistant, language: language === "fa" ? "fa-IR" : language });
  });
  return (
    <>
      <Title key="privacy">{t("privacy.title")}</Title>
      <ul className="grid list-disc gap-2 ps-5 text-soft">
        <li>{t("privacy.what")}</li>
        {view.steps.some((s) => s.type === "VIDEO_DECLARATION") ? <li>{t("privacy.declaration")}</li> : null}
        <li>{t("privacy.why")}</li>
        <li>{t("privacy.who")}</li>
        <li>{t("privacy.keep", { face: number(view.retention_days.face), documents: number(view.retention_days.documents) })}</li>
      </ul>
      <Choice type="checkbox" name="privacy" checked={privacy} onChange={setPrivacy} title={t("privacy.accept")} detail={t("privacy.accept.detail")} />
      <Choice type="checkbox" name="face" checked={face} onChange={setFace} title={t("privacy.face")} detail={t("privacy.face.detail")} />
      {offer ? (
        <section className="grid gap-2 rounded-2xl border border-line/70 bg-raise p-4">
          <h2 className="font-semibold">{t("assistant.title")}</h2>
          <AssistantTerms offer={offer} />
        </section>
      ) : null}
      {error ? <Notice tone="bad">{error}</Notice> : null}
      <div className="mt-auto grid gap-2 pt-2">
        <Button busy={busy} disabled={!privacy} onClick={() => save(offer !== null)}>{t(offer ? `privacy.start.${offer.start}` : "privacy.save")}</Button>
        {offer ? <Button kind="plain" disabled={!privacy || busy} onClick={() => save(false)}>{t("privacy.without")}</Button> : null}
        <Button kind="plain" onClick={() => setReading(false)}>{t("back")}</Button>
      </div>
    </>
  );
}
