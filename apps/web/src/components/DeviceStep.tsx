"use client";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useAction, useApi } from "@kyc/ui/api";
import { Button, Notice, Title } from "@kyc/ui/parts";
import { useI18n } from "@/i18n";
import type { StepProps } from "@/types";
import { closeCamera, openCamera, refusal, sharpEnough } from "./camera";
import { useStep } from "./useStep";

export function DeviceStep({ view, step, next, led }: StepProps): ReactNode {
  const api = useApi();
  const { t } = useI18n();
  const { busy, error, send } = useStep(next);
  const camera = useAction();
  const [problem, setProblem] = useState<"camera.blocked" | "camera.missing" | "device.weak" | null>(null);

  const check = (): void => camera.run(async () => {
    setProblem(null);
    try {
      const stream = await openCamera("environment");
      const { width, height } = stream.getVideoTracks()[0]?.getSettings() ?? {};
      closeCamera(stream);
      if (width && height && !sharpEnough(width, height)) return setProblem("device.weak");
    } catch (err) {
      return setProblem(`camera.${refusal(err)}`);
    }
    send(async () => { await api.post(`/me/steps/${step.id}/device-check`, { camera: true }); });
  });
  // The AI officer has said what this is and that the browser will ask, so the test begins by itself: once. After a refusal the button is there.
  const begun = useRef(false);
  useEffect(() => {
    if (!led || begun.current) return;
    begun.current = true;
    check();
  });
  return (
    <>
      <Title>{t("device.title")}</Title>
      <p className="text-soft">{t("device.text")}</p>
      <Notice>{t("device.phone", { platform: view.platform.name })}</Notice>
      {problem ? <Notice tone="bad">{t(problem)}</Notice> : null}
      {error ? <Notice tone="bad">{error}</Notice> : null}
      <Button className="mt-auto" busy={busy || camera.busy} onClick={check}>{t(problem ? "tryAgain" : "device.start")}</Button>
    </>
  );
}
