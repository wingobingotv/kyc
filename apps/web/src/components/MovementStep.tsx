"use client";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useApi } from "@kyc/ui/api";
import { Button, Notice, Title } from "@kyc/ui/parts";
import { useI18n } from "@/i18n";
import type { StepProps } from "@/types";
import { filmSheet, useCamera } from "./camera";
import { OtherWay } from "./OtherWay";
import { Problem } from "./Problem";
import { useStep } from "./useStep";

type Action = "TURN_LEFT" | "TURN_RIGHT" | "LOOK_UP" | "OPEN_MOUTH" | "SMILE";
interface Challenge { id: string; action: Action; position: number; total: number }
/** Time to read what to do, and then to do it. */
const READ_MS = 1800;
const FILM_MS = 3000;
/** The picture is a mirror, so the user's own left is on the left. These stay as they are in every language. */
const SIGN: Record<Action, string> = { TURN_LEFT: "←", TURN_RIGHT: "→", LOOK_UP: "↑", OPEN_MOUTH: "○", SMILE: "⌣" };

/** Three movements in a row. The server chooses each one only when it is asked for. */
export function MovementStep({ step, next }: StepProps): ReactNode {
  const api = useApi();
  const { t, number } = useI18n();
  const { busy, error, send } = useStep(next);
  const [on, setOn] = useState(false);
  const { video, state, retry } = useCamera("user", on);
  const [now, setNow] = useState<{ challenge: Challenge; filming: boolean } | null>(null);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);

  const begin = (): void => send(async () => {
    try {
      for (;;) {
        const { challenge } = await api.post<{ challenge: Challenge | null }>(`/me/steps/${step.id}/challenge`);
        if (!challenge || !alive.current || !video.current) return;
        setNow({ challenge, filming: false });
        await new Promise((done) => setTimeout(done, READ_MS));
        if (!alive.current || !video.current) return;
        setNow({ challenge, filming: true });
        const sheet = await filmSheet(video.current, FILM_MS);
        setNow({ challenge, filming: false });
        const { problem, finished } = await api.post<{ problem: string | null; finished: boolean }>(`/me/steps/${step.id}/movement`, sheet);
        if (problem || finished) return;
      }
    } finally {
      setNow(null);
    }
  });

  if (!on) {
    return (
      <>
        <Title key="intro">{t("move.title")}</Title>
        <p className="text-soft">{t("move.text")}</p>
        <Problem reason={step.problem} />
        <ul className="list-disc ps-5 text-soft">
          <li>{t("move.tip.light")}</li>
          <li>{t("move.tip.alone")}</li>
          <li>{t("move.tip.slow")}</li>
        </ul>
        <div className="mt-auto grid gap-2">
          <Button onClick={() => setOn(true)}>{t("device.start")}</Button>
          <OtherWay step={step} next={next} />
        </div>
      </>
    );
  }
  const broken = state === "blocked" || state === "missing";
  return (
    <>
      <Title key="film">{t("move.title")}</Title>
      {now ? (
        <div className="grid gap-1 text-center" role="status">
          <p className="text-sm text-soft">{t("move.count", { position: number(now.challenge.position), total: number(now.challenge.total) })}</p>
          <p className="text-xl font-bold"><span aria-hidden dir="ltr" className="me-2 text-main">{SIGN[now.challenge.action]}</span>{t(`move.${now.challenge.action}`)}</p>
          <p className={now.filming ? "font-semibold text-main" : "text-soft"}>{t(now.filming ? "move.now" : "move.ready")}</p>
        </div>
      ) : <Problem reason={step.problem} />}
      <div className="relative grid min-h-56 flex-1 place-items-center overflow-hidden rounded-2xl bg-black/90 text-white">
        <video ref={video} playsInline muted aria-label={t("camera.live")} className={`max-h-[52dvh] max-w-full -scale-x-100 rounded-2xl ${state === "ready" ? "" : "invisible"}`} />
        {state === "ready" ? <div aria-hidden className={`pointer-events-none absolute aspect-[3/4] h-[78%] rounded-[50%] border-4 ${now?.filming ? "border-teal-300" : "border-white/60"}`} /> : null}
        {state === "starting" ? <p role="status" className="absolute">{t("camera.starting")}</p> : null}
      </div>
      {broken ? <Notice tone="bad">{t(`camera.${state}`)}</Notice> : null}
      {error ? <Notice tone="bad">{error}</Notice> : null}
      <div className="mt-auto grid gap-2">
        {broken ? <Button onClick={retry}>{t("tryAgain")}</Button> : <Button busy={busy} disabled={state !== "ready"} onClick={begin}>{t(step.problem ? "tryAgain" : "move.start")}</Button>}
        {busy ? null : <OtherWay step={step} next={next} />}
      </div>
    </>
  );
}
