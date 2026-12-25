"use client";
import { useEffect, useState, type ReactNode } from "react";
import { useApi } from "@kyc/ui/api";
import { Button, Notice, Title } from "@kyc/ui/parts";
import { useI18n } from "@/i18n";
import type { StepProps } from "@/types";
import { useCamera } from "./camera";
import { useGuide, useLooks } from "./guide";
import { Problem } from "./Problem";
import { useStep } from "./useStep";

const PICTURE = "max-h-[56dvh] max-w-full rounded-3xl";

/** Take, look, confirm. The whole picture is shown, so what is sent is exactly what was seen. */
export function PhotoStep({ view, step, next, led }: StepProps): ReactNode {
  const api = useApi();
  const { t } = useI18n();
  const { busy, error, send } = useStep(next);
  const [photo, setPhoto] = useState<{ blob: Blob; url: string } | null>(null);
  const face = step.type === "PASSIVE_LIVENESS";
  const { video, state, retry, take } = useCamera(face ? "user" : "environment", !photo);
  // The first photo is taken by itself when the picture is good. Whoever wants another one presses the button.
  const [auto, setAuto] = useState(true);
  useEffect(() => () => { if (photo) URL.revokeObjectURL(photo.url); }, [photo]);

  const front = view.document?.type === "PASSPORT" ? "front.passport" : "front.title";
  const title = t(face ? "face.title" : step.type === "DOCUMENT_BACK" ? "back.title" : front);
  const broken = state === "blocked" || state === "missing";
  const shoot = (): void => {
    setAuto(false);
    void take().then((blob) => setPhoto({ blob, url: URL.createObjectURL(blob) }), retry);
  };
  const advice = useGuide(video, state === "ready" && !photo, auto ? shoot : null);
  // The AI officer cannot see the camera. The platform's own software looks at the live picture and tells it what to say.
  const watched = led && step.watched;
  useLooks(video, watched && state === "ready" && !photo, (frame) => api.post(`/me/steps/${step.id}/look`, frame));
  const confirm = (blob: Blob): void => send(async () => {
    const { accepted } = await api.post<{ accepted: boolean }>(`/me/steps/${step.id}/image`, blob);
    if (!accepted) setPhoto(null);
  });

  return (
    <>
      <Title>{title}</Title>
      {photo ? <p>{t("camera.check")}</p> : (
        <>
          <p className="text-soft">{t(face ? "face.tip" : "document.tip")}</p>
          {watched ? <p className="text-sm text-soft">{t("camera.watched")}</p> : null}
          <Problem reason={step.problem} />
        </>
      )}
      <div className="viewfinder relative grid min-h-56 flex-1 place-items-center overflow-hidden rounded-3xl text-white">
        {photo ? <img src={photo.url} alt={t("camera.preview")} className={PICTURE} /> : (
          <>
            {/* People expect to see themselves as in a mirror. The photo itself is not mirrored. */}
            <video ref={video} playsInline muted aria-label={t("camera.live")} className={`${PICTURE} ${face ? "-scale-x-100" : ""} ${state === "ready" ? "" : "invisible"}`} />
            {state === "ready" ? <div aria-hidden className={`pointer-events-none absolute border-3 border-teal-300 ${face ? "aspect-[3/4] h-[70%] rounded-[50%]" : "aspect-[1.586] w-[80%] max-w-md rounded-xl"}`} /> : null}
            {state === "starting" ? <p role="status" className="absolute">{t("camera.starting")}</p> : null}
          </>
        )}
      </div>
      {photo || !advice ? null : <p role="status" className={`text-center font-semibold ${advice === "good" ? "text-main" : "text-warn"}`}>{t(advice === "good" && !auto ? "guide.ready" : `guide.${advice}`)}</p>}
      {broken ? <Notice tone="bad">{t(`camera.${state}`)}</Notice> : null}
      {error ? <Notice tone="bad">{error}</Notice> : null}
      <div className="mt-auto grid gap-2">
        {photo ? (
          <>
            <Button busy={busy} onClick={() => confirm(photo.blob)}>{t("camera.use")}</Button>
            <Button kind="plain" disabled={busy} onClick={() => setPhoto(null)}>{t("camera.again")}</Button>
          </>
        ) : broken ? <Button onClick={retry}>{t("tryAgain")}</Button> : <Button disabled={state !== "ready"} onClick={shoot}>{t("camera.take")}</Button>}
      </div>
    </>
  );
}
