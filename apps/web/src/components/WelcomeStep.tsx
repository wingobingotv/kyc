"use client";
import { useState, type ReactNode } from "react";
import { useApi } from "@kyc/ui/api";
import { Button, Choice, Notice, Title } from "@kyc/ui/parts";
import { useI18n } from "@/i18n";
import type { StepProps } from "@/types";
import { AssistantTerms } from "./Assistant";
import { useStep } from "./useStep";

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
        <div className="rounded-xl border border-line px-4 py-3">
          <p className="text-sm text-soft">{t("welcome.account", { platform })}</p>
          <p className="font-semibold"><bdi>{view.account}</bdi></p>
          <p className="mt-1 text-sm text-warn">{t("welcome.notYou")}</p>
        </div>
        <div>
          <h2 className="font-semibold">{t("welcome.need")}</h2>
          <ul className="list-disc ps-5 text-soft">
            <li>{t("welcome.need.document")}</li>
            <li>{t("welcome.need.camera")}</li>
            <li>{t("welcome.need.light")}</li>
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
        <section className="grid gap-2 rounded-xl border border-line p-4">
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
