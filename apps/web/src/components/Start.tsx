"use client";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { asFailure, useApi } from "@kyc/ui/api";
import { Button } from "@kyc/ui/parts";
import { useI18n } from "@/i18n";
import { Frame, Screen } from "./Screen";

/** Swaps the platform's one-time code for a session cookie. The code leaves the address bar first. */
export function Start(): ReactNode {
  const api = useApi();
  const router = useRouter();
  const { t } = useI18n();
  const grant = useRef<string | null>(null);
  const [failed, setFailed] = useState<"link" | "network" | null>(null);
  const [round, setRound] = useState(0);
  useEffect(() => {
    if (grant.current === null) {
      grant.current = new URLSearchParams(window.location.hash.slice(1)).get("grant") ?? "";
      window.history.replaceState(null, "", "/start");
    }
    // The code works once, so each round sends it once even if React runs the effect again.
    const sending = new AbortController();
    const timer = setTimeout(() => {
      api.post("/verification-sessions/exchange-token", { grant: grant.current }).then(
        () => router.replace("/"),
        (err: unknown) => { if (!sending.signal.aborted) setFailed(asFailure(err).code === "NETWORK" ? "network" : "link"); },
      );
    });
    return () => { clearTimeout(timer); sending.abort(); };
  }, [api, router, round]);

  if (failed === "network") {
    return <Screen mark="bad" title={t("error.NETWORK")} actions={<Button onClick={() => { setFailed(null); setRound(round + 1); }}>{t("tryAgain")}</Button>} />;
  }
  if (failed) return <Screen mark="warn" title={t("link.title")} text={t("link.text")} />;
  return <Frame><p role="status" className="text-soft">{t("loading")}</p></Frame>;
}
