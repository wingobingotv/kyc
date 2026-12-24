"use client";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { ApiFailure, useApi } from "@kyc/ui/api";
import { Button, Notice, Title } from "@kyc/ui/parts";
import { useI18n } from "@/i18n";
import type { StepProps } from "@/types";
import { openForSpeech, record, useCamera } from "./camera";
import { OtherWay } from "./OtherWay";
import { Problem } from "./Problem";
import { useStep } from "./useStep";

interface Sentence { id: string; text: string; max_seconds: number }
/** Nobody says the sentence faster. It keeps a double press from ending the film at once. */
const SHORTEST = 3;

/** Agree, read the sentence out, look at the film, send it. */
export function DeclarationStep({ view, step, next, call }: StepProps): ReactNode {
  const api = useApi();
  const { t, language, number } = useI18n();
  const { busy, error, send } = useStep(next);
  const [sentence, setSentence] = useState<Sentence | null>(null);
  const [film, setFilm] = useState<{ blob: Blob; url: string } | null>(null);
  const [seconds, setSeconds] = useState<number | null>(null);
  const { hush, borrow } = call;
  const open = useCallback(() => openForSpeech(borrow()), [borrow]);
  const { stream, video, state, retry } = useCamera("user", sentence !== null && !film, open);
  const stop = useRef<(() => void) | null>(null);
  useEffect(() => () => { if (film) URL.revokeObjectURL(film.url); }, [film]);
  useEffect(() => () => {
    stop.current?.();
    hush(false);
  }, [hush]);

  const outside = view.declaration?.outside ?? false;
  const agree = (): void => send(async () => {
    setSentence(await api.post<Sentence>(`/me/steps/${step.id}/declaration`, { consent: true, language: language === "fa" ? "fa-IR" : language, outside }));
  });
  const start = (): void => {
    if (!stream.current || !sentence) return;
    hush(true);
    const running = record(stream.current);
    const begun = Date.now();
    setSeconds(0);
    const timer = setInterval(() => {
      const passed = Math.floor((Date.now() - begun) / 1000);
      setSeconds(passed);
      if (passed >= sentence.max_seconds) running.stop();
    }, 250);
    stop.current = running.stop;
    void running.film.then((blob) => setFilm({ blob, url: URL.createObjectURL(blob) }), retry).finally(() => {
      clearInterval(timer);
      stop.current = null;
      setSeconds(null);
      hush(false);
    });
  };
  const deliver = (blob: Blob): void => send(async () => {
    try {
      await api.post(`/me/steps/${step.id}/declarations/${sentence!.id}/video`, blob);
    } catch (err) {
      if (err instanceof ApiFailure && err.code === "DECLARATION_EXPIRED") setSentence(null);
      if (err instanceof ApiFailure && ["DECLARATION_EXPIRED", "FILE_INVALID"].includes(err.code)) setFilm(null);
      throw err;
    }
  });

  if (step.checking) {
    // Another try has a new code, so it begins with a new sentence.
    if (sentence) {
      setSentence(null);
      setFilm(null);
    }
    return (
      <>
        <Title key="checking">{t("declare.checking")}</Title>
        <p role="status" className="text-soft">{t("declare.checking.text")}</p>
      </>
    );
  }
  if (!sentence) {
    return (
      <>
        <Title key="intro">{t("declare.title")}</Title>
        <p className="text-soft">{t("declare.text", { platform: view.platform.name })}</p>
        <Problem reason={step.problem} />
        <ul className="grid list-disc gap-2 ps-5 text-soft">
          <li>{t("declare.what")}</li>
          <li>{t(outside ? "declare.outside" : "declare.inside")}</li>
          <li>{t("declare.keep", { days: number(view.retention_days.face) })}</li>
        </ul>
        {error ? <Notice tone="bad">{error}</Notice> : null}
        <div className="mt-auto grid gap-2">
          <Button busy={busy} onClick={agree}>{t("declare.agree")}</Button>
          <OtherWay step={step} next={next} />
        </div>
      </>
    );
  }
  const broken = state === "blocked" || state === "missing";
  const filming = seconds !== null;
  return (
    <>
      <Title key="film">{t(film ? "declare.look" : "declare.say")}</Title>
      {film ? null : <p dir="auto" className="rounded-2xl border-2 border-main bg-raise p-4 text-xl leading-loose font-semibold">{sentence.text}</p>}
      <div className="relative grid min-h-48 flex-1 place-items-center overflow-hidden rounded-2xl bg-black/90 text-white">
        {film ? <video src={film.url} controls playsInline aria-label={t("declare.film")} className="max-h-[48dvh] max-w-full rounded-2xl" /> : (
          <>
            <video ref={video} playsInline muted aria-label={t("camera.live")} className={`max-h-[42dvh] max-w-full -scale-x-100 rounded-2xl ${state === "ready" ? "" : "invisible"}`} />
            {filming ? <p className="absolute start-3 top-3 flex items-center gap-2 rounded-full bg-black/70 px-3 py-1 text-sm font-semibold"><span aria-hidden className="size-2.5 rounded-full bg-red-500" />{t("declare.time", { seconds: number(seconds), total: number(sentence.max_seconds) })}</p> : null}
            {state === "starting" ? <p role="status" className="absolute">{t("camera.starting")}</p> : null}
          </>
        )}
      </div>
      {broken ? <Notice tone="bad">{t(`declare.${state}`)}</Notice> : null}
      {error ? <Notice tone="bad">{error}</Notice> : null}
      <div className="mt-auto grid gap-2">
        {film ? (
          <>
            <Button busy={busy} onClick={() => deliver(film.blob)}>{t("declare.send")}</Button>
            <Button kind="plain" disabled={busy} onClick={() => setFilm(null)}>{t("declare.again")}</Button>
          </>
        ) : broken ? <Button onClick={retry}>{t("tryAgain")}</Button>
          : filming ? <Button disabled={seconds < SHORTEST} onClick={() => stop.current?.()}>{t("declare.done")}</Button>
          : <Button disabled={state !== "ready"} onClick={start}>{t("declare.start")}</Button>}
        {film || filming ? null : <OtherWay step={step} next={next} />}
      </div>
    </>
  );
}
