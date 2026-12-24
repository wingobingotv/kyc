"use client";
import { useState, type ReactNode } from "react";
import { Button, Dialog, Notice } from "@kyc/ui/parts";
import { useI18n } from "@/i18n";
import type { VoiceCall } from "./useCall";

/** The offer of a call, and the call itself. It stays in view while the step below scrolls. */
export function CallBar({ call, offered }: { call: VoiceCall; offered: boolean }): ReactNode {
  const { t, language } = useI18n();
  const [asking, setAsking] = useState(false);

  if (call.phase === "off") {
    if (!offered && !call.note) return null;
    return (
      <>
        {call.note ? <Notice tone={call.note === "ended" ? "info" : "warn"}>{t(`call.${call.note}`)}</Notice> : null}
        {offered && call.note !== "limit" ? <Button kind="plain" onClick={() => setAsking(true)}>{t("call.open")}</Button> : null}
        {asking ? (
          <Dialog title={t("call.title")} close={t("close")} onClose={() => setAsking(false)}>
            <p>{t("call.text")}</p>
            <Notice>{t("call.privacy")}</Notice>
            <p className="text-soft">{t("call.choice")}</p>
            <Button onClick={() => { setAsking(false); call.start(language === "fa" ? "fa-IR" : language); }}>{t("call.agree")}</Button>
          </Dialog>
        ) : null}
      </>
    );
  }
  const live = call.phase === "live";
  return (
    <section aria-label={t("call.title")} className="sticky top-2 z-10 grid gap-3 rounded-2xl border border-main bg-card p-4 shadow-lg">
      <p className="flex items-center gap-2 font-semibold">
        <span aria-hidden className={`size-2.5 shrink-0 rounded-full bg-main ${live && call.officer !== "speaking" ? "" : "animate-pulse"}`} />
        {t(live ? `call.${call.officer}` : "call.connecting")}
      </p>
      {/* Not a live region: a screen reader would talk over the officer's voice, which says the same. */}
      {live && call.caption ? <p className="max-h-24 overflow-y-auto text-sm text-soft">{call.caption}</p> : null}
      <div className="flex flex-wrap gap-2">
        {live && call.silent ? <Button small onClick={call.unsilence}>{t("call.sound")}</Button> : null}
        {live ? <Button small kind="plain" onClick={call.mute}>{t(call.muted ? "call.unmute" : "call.mute")}</Button> : null}
        <Button small kind="bad" onClick={call.end}>{t("call.end")}</Button>
      </div>
    </section>
  );
}
