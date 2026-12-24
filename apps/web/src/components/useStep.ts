"use client";
import { useCallback } from "react";
import { ApiFailure, useAction } from "@kyc/ui/api";
import { useI18n } from "@/i18n";

interface StepAction {
  busy: boolean;
  error: string | null;
  failure: ApiFailure | null;
  send: (work: () => Promise<void>) => void;
}

/** Sends one step. If it was already done elsewhere, or the session has ended, the page simply catches up. */
export function useStep(next: () => Promise<void>): StepAction {
  const { t, code } = useI18n();
  const { busy, failure, run } = useAction();
  const send = useCallback((work: () => Promise<void>) => run(async () => {
    try {
      await work();
    } catch (err) {
      if (!(err instanceof ApiFailure) || (err.status !== 401 && err.code !== "STEP_NOT_ACTIVE")) throw err;
    }
    await next();
  }), [run, next]);
  const text = failure && code("error", failure.code);
  return { busy, failure, send, error: failure && (text === failure.code ? t("error.other") : text) };
}
