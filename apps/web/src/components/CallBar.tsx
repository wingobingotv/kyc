"use client";
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { RemoteTrack } from "livekit-client";
import { Button, Dialog, Notice } from "@kyc/ui/parts";
import { useI18n } from "@/i18n";
import type { VideoOffer } from "@/types";
import type { Call } from "./useCall";

interface CallBarProps {
  call: Call;
  offered: boolean;
  video: VideoOffer | null;
  /** The user's own camera is open below and comes first, so the officer makes room. */
  camera: boolean;
}

/** The offer of a call, and the call itself. It stays in view while the step below scrolls. */
export function CallBar({ call, offered, video, camera }: CallBarProps): ReactNode {
  const { t, language } = useI18n();
  const [asking, setAsking] = useState(false);
  const title = t(video ? "video.title" : "call.title");

  if (call.phase === "off") {
    if (!offered && !call.note) return null;
    return (
      <>
        {call.note ? <Notice tone={call.note === "ended" ? "info" : "warn"}>{t(`call.${call.note}`)}</Notice> : null}
        {offered && call.note !== "limit" ? <Button kind="plain" onClick={() => setAsking(true)}>{t("call.open")}</Button> : null}
        {asking ? (
          <Dialog title={title} close={t("close")} onClose={() => setAsking(false)}>
            <p>{t("call.text")}</p>
            {video ? <p>{t("video.text")}</p> : null}
            <Notice>{t("call.privacy")}{video ? ` ${t("video.privacy")}` : null}</Notice>
            <p className="text-soft">{t("call.choice")}</p>
            <Button onClick={() => { setAsking(false); call.start(language === "fa" ? "fa-IR" : language, video); }}>{t("call.agree")}</Button>
          </Dialog>
        ) : null}
      </>
    );
  }
  const live = call.phase === "live";
  const speaking = live && call.officer === "speaking";
  const small = camera && call.video === "on";
  return (
    <section aria-label={title} className={`sticky top-2 z-10 rounded-2xl border border-main bg-card p-4 shadow-lg ${small ? "grid grid-cols-[5.5rem_1fr] items-start gap-3" : "grid gap-3"}`}>
      {call.picture ? <Picture track={call.picture} label={t("video.label")} small={small} /> : null}
      <div className="grid min-w-0 gap-3">
        <div className="flex items-center gap-3">
          {call.picture ? null : <Waves moving={speaking} />}
          <p className="min-w-0 flex-1 font-semibold">{t(live ? `call.${call.officer}` : "call.connecting")}</p>
          <Signal state={call.connection} label={t(`connection.${call.connection}`)} />
        </div>
        {call.connection !== "good" ? <p aria-hidden className="text-sm text-warn">{t(`connection.${call.connection}`)}</p> : null}
        {call.video === "starting" ? <p role="status" className="text-sm text-soft">{t("video.starting")}</p> : null}
        {call.videoNote ? <p role="status" className="text-sm text-warn">{t(`video.${call.videoNote}`)}</p> : null}
        {/* Not a live region: a screen reader would talk over the officer's voice, which says the same. */}
        {live && call.caption ? <p className={`overflow-y-auto text-sm text-soft ${small ? "max-h-12" : "max-h-24"}`}>{call.caption}</p> : null}
        <div className="flex flex-wrap gap-2">
          {live && call.silent ? <Button small onClick={call.unsilence}>{t("call.sound")}</Button> : null}
          {live ? <Button small kind="plain" onClick={call.mute}>{t(call.muted ? "call.unmute" : "call.mute")}</Button> : null}
          {live && video && call.video === "off" && call.videoNote !== "limit" ? <Button small kind="plain" onClick={call.show}>{t("video.show")}</Button> : null}
          {live && video?.optional && call.video !== "off" ? <Button small kind="plain" onClick={call.hide}>{t("video.hide")}</Button> : null}
          <Button small kind="bad" onClick={call.end}>{t("call.end")}</Button>
        </div>
      </div>
    </section>
  );
}

/** Only ever the live picture. When it is gone, the waves take its place. */
function Picture({ track, label, small }: { track: RemoteTrack; label: string; small: boolean }): ReactNode {
  const video = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const element = video.current!;
    track.attach(element);
    return () => void track.detach(element);
  }, [track]);
  return <video ref={video} autoPlay playsInline muted aria-label={label} className={`w-full rounded-xl bg-black object-cover ${small ? "aspect-[3/4]" : "aspect-video max-h-[42dvh]"}`} />;
}

const HEIGHTS = ["h-2", "h-4", "h-6", "h-4", "h-2"];
function Waves({ moving }: { moving: boolean }): ReactNode {
  return (
    <span aria-hidden className="flex h-6 shrink-0 items-center gap-1">
      {HEIGHTS.map((height, i) => <span key={i} className={`w-1 rounded-full bg-main ${moving ? `wave ${height}` : "h-1.5"}`} style={{ animationDelay: `${i * 120}ms` }} />)}
    </span>
  );
}

const BARS = { good: 3, weak: 1, lost: 0 };
function Signal({ state, label }: { state: Call["connection"]; label: string }): ReactNode {
  return (
    <span role="img" aria-label={label} title={label} className="flex h-4 shrink-0 items-end gap-0.5">
      {["h-1.5", "h-2.5", "h-4"].map((height, i) => <span key={height} className={`w-1 rounded-sm ${height} ${i < BARS[state] ? (state === "good" ? "bg-main" : "bg-warn") : "bg-line"}`} />)}
    </span>
  );
}
