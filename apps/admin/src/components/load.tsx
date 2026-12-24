"use client";
import Link from "next/link";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { asFailure, useApi, type ApiFailure } from "@kyc/ui/api";
import { Button, buttonClass, Notice } from "@kyc/ui/parts";
import { useI18n } from "@/i18n";

interface Loaded<T> { path: string; data: T | null; failure: ApiFailure | null }

/** Loads one address, and again on `reload`. An answer for an address that has been left is dropped. */
export function useLoad<T>(path: string): { data: T | null; failure: ApiFailure | null; reload: () => void } {
  const api = useApi();
  const [round, setRound] = useState(0);
  const [state, setState] = useState<Loaded<T>>({ path, data: null, failure: null });
  useEffect(() => {
    let wanted = true;
    api.get<T>(path).then(
      (data) => { if (wanted) setState({ path, data, failure: null }); },
      (err: unknown) => { if (wanted) setState((s) => ({ path, data: s.path === path ? s.data : null, failure: asFailure(err) })); },
    );
    return () => { wanted = false; };
  }, [api, path, round]);
  const reload = useCallback(() => setRound((n) => n + 1), []);
  const current = state.path === path;
  return { data: current ? state.data : null, failure: current ? state.failure : null, reload };
}

export function Failure({ failure, retry }: { failure: ApiFailure | null; retry?: () => void }): ReactNode {
  const { t, code } = useI18n();
  if (!failure) return null;
  const known = code("error", failure.code);
  return (
    <Notice tone="bad">
      <p>{known === failure.code ? t("error.other") : known}</p>
      {failure.status === 401 && failure.code !== "SIGN_IN_FAILED" ? <Link href="/sign-in" className={`mt-3 ${buttonClass("plain", true)}`}>{t("signIn")}</Link> : retry ? <Button kind="plain" small className="mt-3" onClick={retry}>{t("tryAgain")}</Button> : null}
    </Notice>
  );
}

/** Codes, numbers of cases and addresses keep their own direction inside Persian and Arabic. */
export const Code = ({ children }: { children: ReactNode }): ReactNode => <bdi dir="ltr" className="font-mono text-[0.92em] break-all">{children}</bdi>;

const TONE: Record<string, string> = {
  APPROVED: "text-main", PASSED: "text-main", SENT: "text-main", COMPLETED: "text-main",
  UNDER_REVIEW: "text-warn", NEEDS_REVIEW: "text-warn", RESUBMISSION_REQUIRED: "text-warn", RETRY: "text-warn", PARTIAL: "text-warn",
  REJECTED: "text-bad", TECHNICAL_ERROR: "text-bad", DEAD: "text-bad", FAILED: "text-bad",
};
export const Status = ({ value, children }: { value: string; children: ReactNode }): ReactNode => <span className={`font-semibold ${TONE[value] ?? "text-soft"}`}>{children}</span>;
