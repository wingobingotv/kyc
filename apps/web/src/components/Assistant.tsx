"use client";
import { useCallback, useEffect, useRef, useState, type ButtonHTMLAttributes, type FormEvent, type ReactNode } from "react";
import type { RemoteTrack } from "livekit-client";
import { Button, Dialog, Notice } from "@kyc/ui/parts";
import { useI18n } from "@/i18n";
import type { CallOffer, RecordingOffer, SessionMode } from "@/types";
import { useCamera } from "./camera";
import { MESSAGE_LENGTH, type Call } from "./useCall";

interface AssistantProps {
  call: Call;
  /** Null: nothing new can be started here. A session that runs is still shown. */
  offer: CallOffer | null;
  caseId: string;
  /** The user's own camera is open in the step below and comes first, so the assistant makes room. */
  filming: boolean;
}
interface Part {
  call: Call;
  small: boolean;
}

/** Someone who ended the assistant does not get it back by loading the page again. Per tab, so it is gone with the visit. */
const LEFT = "kyc_assistant_left_";
const STAYS_AWAY = ["ended", "blocked", "limit"];

/**
 * The AI assistant beside the steps. Chat, voice call and video call each have a screen of their own, and each is a session of its own:
 * the one the platform asked for starts by itself, and a press on another one changes to it.
 */
export function Assistant({ call, offer, caseId, filming }: AssistantProps): ReactNode {
  const { t, language } = useI18n();
  const [asking, setAsking] = useState<SessionMode | null>(null);
  const { start, phase, note } = call;
  const left = LEFT + caseId;
  const weakSeconds = offer?.weak_network_seconds ?? 0;

  const begin = useCallback((mode: SessionMode, agreed: string | null) => {
    setAsking(null);
    sessionStorage.removeItem(left);
    start(mode, { language: language === "fa" ? "fa-IR" : language, agreed, weakSeconds });
  }, [language, left, start, weakSeconds]);
  /** A recording is asked about first, each time. Everything else the user has read before this can be pressed. */
  const choose = useCallback((mode: SessionMode) => {
    const found = offer?.modes.find((m) => m.mode === mode);
    if (found?.recording) setAsking(mode);
    else if (found) begin(mode, null);
  }, [begin, offer]);

  // The user agreed to the assistant with the privacy notice, so it comes by itself: once, and not after they sent it away.
  const came = useRef(false);
  useEffect(() => {
    if (!offer?.ready || !offer.agreed || came.current || phase !== "off" || sessionStorage.getItem(left)) return;
    came.current = true;
    choose(offer.start);
  }, [choose, left, offer, phase]);
  useEffect(() => {
    if (phase === "off" && note && STAYS_AWAY.includes(note)) sessionStorage.setItem(left, "1");
  }, [left, note, phase]);

  const recording = asking && offer?.modes.find((m) => m.mode === asking)?.recording;
  const question = asking && recording ? <RecordingQuestion mode={asking} recording={recording} agree={(terms) => begin(asking, terms)} close={() => setAsking(null)} /> : null;
  const modes = offer && (phase === "off" || offer.modes.length > 1) ? <Modes call={call} offer={offer} choose={choose} /> : null;

  if (phase === "off") {
    if (!offer?.ready && !note) return null;
    return (
      <section aria-label={t("assistant.title")} className="grid gap-3 rounded-2xl border border-line bg-card p-4">
        <h2 className="font-bold">{t("assistant.title")}</h2>
        {note ? <Notice tone={note === "ended" ? "info" : "warn"}>{t(`call.${note}`)}</Notice> : null}
        {offer?.ready && note !== "limit" ? (
          <>
            {offer.agreed ? (
              <details className="text-sm">
                <summary className="cursor-pointer text-soft">{t("assistant.about")}</summary>
                <div className="pt-2"><AssistantTerms offer={offer} /></div>
              </details>
            ) : <AssistantTerms offer={offer} />}
            <p className="text-sm">{t("assistant.choose")}</p>
            {modes}
          </>
        ) : null}
        {question}
      </section>
    );
  }
  return (
    <section aria-label={t("assistant.title")} className="sticky top-2 z-10 grid gap-3 rounded-2xl border border-main bg-card p-3 shadow-lg">
      {filming ? null : modes}
      {/* The other kind was asked for and the microphone was refused. What runs goes on. */}
      {note ? <p role="alert" className="text-sm text-warn">{t(`call.${note}`)}</p> : null}
      {call.mode === "chat" ? <Chat call={call} small={filming} /> : call.mode === "video" ? <VideoCall call={call} small={filming} /> : <VoiceCall call={call} small={filming} />}
      {question}
    </section>
  );
}

/** What the assistant is and what happens to the user's words. Read before the first session, here or with the privacy notice. */
export function AssistantTerms({ offer }: { offer: CallOffer }): ReactNode {
  const { t } = useI18n();
  return (
    <ul className="grid list-disc gap-1.5 ps-5 text-sm text-soft">
      <li>{t("assistant.text")}</li>
      {offer.modes.map(({ mode }) => <li key={mode}>{t(`assistant.services.${mode}`)}</li>)}
      <li>{t("assistant.numbers")}</li>
      <li>{t(offer.modes.some((m) => m.recording) ? "record.ask" : "record.never")}</li>
      <li>{t("assistant.optional")} {t("assistant.change")}</li>
    </ul>
  );
}

function Modes({ call, offer, choose }: { call: Call; offer: CallOffer; choose: (mode: SessionMode) => void }): ReactNode {
  const { t } = useI18n();
  return (
    <div role="group" aria-label={t("assistant.modes")} className="grid auto-cols-fr grid-flow-col gap-1 rounded-xl bg-raise p-1">
      {offer.modes.map(({ mode }) => {
        const on = call.phase !== "off" && call.mode === mode && !call.pending;
        const coming = call.pending === mode;
        return (
          <button
            key={mode} type="button" aria-pressed={on} aria-busy={coming || undefined} disabled={mode !== "chat" && call.quiet} onClick={() => choose(mode)}
            className={`flex min-h-12 cursor-pointer flex-col items-center justify-center gap-0.5 rounded-lg px-1 py-1.5 text-xs font-semibold transition-colors disabled:cursor-default disabled:opacity-50 sm:flex-row sm:gap-2 sm:text-sm ${on ? "bg-main text-on-main" : coming ? "animate-pulse bg-card text-ink" : "text-ink hover:bg-card"}`}
          >
            <Icon name={mode} />
            <span>{t(`mode.${mode}`)}</span>
          </button>
        );
      })}
    </div>
  );
}

function RecordingQuestion({ mode, recording, agree, close }: { mode: SessionMode; recording: RecordingOffer; agree: (terms: string | null) => void; close: () => void }): ReactNode {
  const { t, number } = useI18n();
  return (
    <Dialog title={t(`mode.${mode}`)} close={t("close")} onClose={close}>
      <Notice tone="warn">
        <strong>{t("record.title")}</strong>
        <ul className="mt-1 list-disc ps-5">
          <li>{t(recording.video ? "record.video" : "record.audio")}</li>
          {recording.transcript ? <li>{t("record.text")}</li> : null}
          <li>{t("record.keep", { days: number(recording.days) })}</li>
          <li>{t(recording.required ? "record.required" : "record.free")}</li>
        </ul>
      </Notice>
      <Button onClick={() => agree(recording.terms)}>{t("record.agree")}</Button>
      {recording.required ? null : <Button kind="plain" onClick={() => agree(null)}>{t("record.without")}</Button>}
    </Dialog>
  );
}

// ---- Voice call

function VoiceCall({ call, small }: Part): ReactNode {
  const { t } = useI18n();
  const live = call.phase === "live";
  const speaking = live && call.officer === "speaking";
  const state = t(live ? `call.${call.officer}` : "call.connecting");
  if (small) {
    return (
      <div className="grid gap-2">
        <div className="flex items-center gap-3">
          <Waves moving={speaking} />
          <p className="min-w-0 flex-1 truncate font-semibold">{state}</p>
          <Recorded call={call} />
          <Controls call={call} small />
        </div>
        <Remarks call={call} />
      </div>
    );
  }
  return (
    <div className="grid justify-items-center gap-2 text-center">
      <div className="flex min-h-5 w-full items-center justify-between gap-3">
        <Recorded call={call} />
        <span className="ms-auto"><Signal state={call.connection} label={t(`connection.${call.connection}`)} /></span>
      </div>
      <div aria-hidden className={`grid size-20 place-items-center rounded-full bg-raise ring-main transition-shadow ${speaking ? "ring-4" : "ring-1"}`}><Waves moving={speaking} /></div>
      <p className="font-semibold">{state}</p>
      <Clock since={call.since} />
      <Remarks call={call} />
      <Caption call={call} className="max-h-20" />
      <Controls call={call} />
    </div>
  );
}

// ---- Video call

/** Small: it is only there so that the user sees themselves, as in any video call. It is never sent and never recorded. */
const openPreview = (): Promise<MediaStream> => {
  if (!navigator.mediaDevices) return Promise.reject(new Error("No camera"));
  return navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: "user" }, width: { ideal: 320 }, height: { ideal: 240 } } });
};

function VideoCall({ call, small }: Part): ReactNode {
  const { t } = useI18n();
  const [wanted, setWanted] = useState(true);
  // A step that films needs the camera itself, and a phone gives it to one user at a time.
  const { video: mirror, state: camera } = useCamera("user", wanted && !small, openPreview);
  const live = call.phase === "live";
  // It waits for its face before the first word and does not hear the user yet.
  const waiting = !live || (call.video === "starting" && call.officer === "listening" && !call.caption);
  const state = t(waiting ? "call.connecting" : `call.${call.officer}`);
  const again = live && call.video === "off" && call.videoNote !== "limit";
  return (
    <div className={small ? "grid grid-cols-[5.5rem_1fr] items-start gap-3" : "grid gap-3"}>
      <div className="relative overflow-hidden rounded-xl bg-black text-white">
        {call.picture ? <Picture track={call.picture} label={t("video.label")} small={small} /> : (
          <div className={`grid place-content-center justify-items-center gap-2 p-3 text-center text-sm ${small ? "aspect-[3/4]" : "aspect-video max-h-[42dvh] w-full"}`}>
            <Waves moving={live && call.officer === "speaking"} />
            {small || call.video !== "starting" ? null : <p role="status">{t("video.starting")}</p>}
          </div>
        )}
        {small ? null : (
          <>
            <p className="absolute start-2 top-2 flex items-center gap-2 rounded-full bg-black/60 px-2.5 py-1 text-xs"><span>{state}</span><Clock since={call.since} /></p>
            <span className="absolute end-2 top-2 flex items-center gap-2 rounded-full bg-black/60 px-2.5 py-1"><Recorded call={call} /><Signal state={call.connection} label={t(`connection.${call.connection}`)} /></span>
            <video ref={mirror} autoPlay playsInline muted aria-label={t("video.self")} className={`absolute end-2 bottom-2 aspect-[3/4] w-20 -scale-x-100 rounded-lg border border-white/70 bg-black object-cover shadow-lg sm:w-24 ${wanted && camera === "ready" ? "" : "hidden"}`} />
          </>
        )}
      </div>
      <div className="grid min-w-0 gap-2">
        {small ? <p className="truncate font-semibold">{state}</p> : null}
        <Remarks call={call} />
        <Caption call={call} className={small ? "max-h-12" : "max-h-20 text-center"} />
        <Controls call={call} small={small}>
          {small ? null : (
            <Round label={t(wanted ? "video.camera.off" : "video.camera.on")} tone={wanted ? "plain" : "on"} aria-pressed={!wanted} onClick={() => setWanted(!wanted)}>
              <Icon name={wanted ? "video" : "videoOff"} />
            </Round>
          )}
          {again ? <Button small kind="plain" onClick={call.show}>{t("video.show")}</Button> : null}
        </Controls>
        {small ? null : <p className="text-center text-xs text-soft">{t(wanted && camera === "blocked" ? "video.self.blocked" : "video.self.note")}</p>}
      </div>
    </div>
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
  return <video ref={video} autoPlay playsInline muted aria-label={label} className={`w-full object-cover ${small ? "aspect-[3/4]" : "aspect-video max-h-[42dvh]"}`} />;
}

// ---- Chat

function Chat({ call, small }: Part): ReactNode {
  const { t } = useI18n();
  const [text, setText] = useState("");
  const list = useRef<HTMLOListElement>(null);
  const live = call.phase === "live";
  const writing = live && call.officer !== "listening";
  const { messages, send } = call;
  // The newest message is the one to read.
  useEffect(() => {
    const all = list.current;
    if (all) all.scrollTop = all.scrollHeight;
  }, [messages, writing]);
  const submit = (event: FormEvent): void => {
    event.preventDefault();
    if (!text.trim()) return;
    send(text);
    setText("");
  };
  return (
    <div className="grid gap-2">
      <div className="flex items-center gap-2">
        <p role="status" className="min-w-0 flex-1 truncate text-sm font-semibold">{t(live ? (writing ? "chat.typing" : "assistant.title") : "call.connecting")}</p>
        <Signal state={call.connection} label={t(`connection.${call.connection}`)} />
        <Button small kind="bad" onClick={call.end}>{t("chat.end")}</Button>
      </div>
      {call.connection === "good" ? null : <p aria-hidden className="text-sm text-warn">{t(`connection.${call.connection}`)}</p>}
      <ol ref={list} role="log" aria-label={t("mode.chat")} className={`grid content-start gap-2 overflow-y-auto rounded-xl bg-raise p-3 ${small ? "max-h-24" : "h-[min(28dvh,15rem)]"}`}>
        {messages.length ? null : <li className="text-sm text-soft">{t("chat.empty")}</li>}
        {messages.map((m) => (
          <li key={m.id} dir="auto" className={`max-w-[85%] rounded-2xl px-3 py-2 text-sm break-words whitespace-pre-wrap ${m.mine ? "justify-self-end rounded-ee-md bg-main text-on-main" : "justify-self-start rounded-es-md border border-line bg-card"}`}>{m.text}</li>
        ))}
        {live && call.officer === "thinking" ? (
          <li aria-hidden className="flex gap-1 justify-self-start rounded-2xl rounded-es-md border border-line bg-card px-3 py-3">
            {[0, 1, 2].map((i) => <span key={i} className="size-1.5 animate-bounce rounded-full bg-soft" style={{ animationDelay: `${i * 150}ms` }} />)}
          </li>
        ) : null}
      </ol>
      <form onSubmit={submit} className="flex items-center gap-2">
        <input
          value={text} onChange={(e) => setText(e.target.value)} maxLength={MESSAGE_LENGTH} disabled={!live} dir="auto" enterKeyHint="send" autoComplete="off"
          aria-label={t("chat.placeholder")} placeholder={t("chat.placeholder")} className="min-h-12 w-full min-w-0 flex-1 rounded-full border border-line bg-card px-4 text-ink disabled:opacity-50"
        />
        <Round type="submit" label={t("chat.send")} tone="main" disabled={!live || !text.trim()}><Icon name="send" /></Round>
      </form>
    </div>
  );
}

// ---- Shared by the calls

/** The sound, the microphone, whatever the call adds, and the end. */
function Controls({ call, small = false, children }: { call: Call; small?: boolean; children?: ReactNode }): ReactNode {
  const { t } = useI18n();
  const live = call.phase === "live";
  return (
    <div className={`flex flex-wrap items-center gap-3 ${small ? "" : "justify-center pt-1"}`}>
      {live && call.silent ? <Button small onClick={call.unsilence}>{t("call.sound")}</Button> : null}
      <Round small={small} label={t(call.muted ? "call.unmute" : "call.mute")} tone={call.muted ? "on" : "plain"} aria-pressed={call.muted} disabled={!live || call.quiet} onClick={call.mute}>
        <Icon name={call.muted ? "microphoneOff" : "microphone"} />
      </Round>
      {children}
      <Round small={small} label={t("call.end")} tone="bad" onClick={call.end}><Icon name="end" /></Round>
    </div>
  );
}

function Recorded({ call }: { call: Call }): ReactNode {
  const { t } = useI18n();
  if (call.recording !== "on") return null;
  return <span className="inline-flex shrink-0 items-center gap-1.5 text-sm font-semibold text-bad"><span aria-hidden className="size-2.5 rounded-full bg-bad" />{t("record.on")}</span>;
}

/** What is not as it should be. Each line is short and goes away by itself. */
function Remarks({ call }: { call: Call }): ReactNode {
  const { t } = useI18n();
  return (
    <>
      {call.recording === "waiting" || call.recording === "missing" ? <p role="status" className={`text-sm ${call.recording === "missing" ? "text-warn" : "text-soft"}`}>{t(`record.${call.recording}`)}</p> : null}
      {call.connection === "good" ? null : <p aria-hidden className="text-sm text-warn">{t(`connection.${call.connection}`)}</p>}
      {call.videoNote ? <p role="status" className="text-sm text-warn">{t(`video.${call.videoNote}`)}</p> : null}
    </>
  );
}

/** Not a live region: a screen reader would talk over the officer's voice, which says the same. */
function Caption({ call, className }: { call: Call; className: string }): ReactNode {
  return call.phase === "live" && call.caption ? <p dir="auto" className={`overflow-y-auto text-sm text-soft ${className}`}>{call.caption}</p> : null;
}

function Clock({ since }: { since: number | null }): ReactNode {
  const { t, number } = useI18n();
  const [now, setNow] = useState(since ?? 0);
  useEffect(() => {
    if (since === null) return;
    const tick = (): void => setNow(Date.now());
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [since]);
  if (since === null) return null;
  const seconds = Math.max(0, Math.floor((now - since) / 1000));
  const two = (n: number): string => (n < 10 ? number(0) : "") + number(n);
  return <time role="timer" aria-label={t("call.duration")} dir="ltr" className="font-mono text-sm tabular-nums">{two(Math.floor(seconds / 60))}:{two(seconds % 60)}</time>;
}

const TONE = { plain: "border border-line bg-raise text-ink hover:bg-line", on: "bg-ink text-card", main: "bg-main text-on-main", bad: "bg-bad text-white" };
/** A round button with a sign on it, as in any call. Its name is for screen readers and for the pointer. */
function Round({ label, tone, small, children, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { label: string; tone: keyof typeof TONE; small?: boolean }): ReactNode {
  return (
    <button type="button" aria-label={label} title={label} {...rest} className={`grid shrink-0 cursor-pointer place-items-center rounded-full transition-colors disabled:cursor-default disabled:opacity-50 ${small ? "size-10" : "size-12"} ${TONE[tone]}`}>
      {children}
    </button>
  );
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

const CAMERA = <><rect x="3" y="6" width="12" height="12" rx="2.5" /><path d="m15 10.5 6-3.5v10l-6-3.5" /></>;
const MICROPHONE = <><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21" /></>;
const CROSSED = <path d="m4 4 16 16" />;
/** Drawn here: the page loads no set of icons for eight signs. */
const SIGNS = {
  chat: <path d="M20.5 11.5a8 8 0 0 1-11.8 7L4 19.5l1.2-4.2a8 8 0 1 1 15.3-3.8Z" />,
  voice: <path d="M5 4h3.2l1.8 4.5-2.3 1.5a11 11 0 0 0 6.3 6.3l1.5-2.3 4.5 1.8V19a2 2 0 0 1-2 2A15 15 0 0 1 3 6a2 2 0 0 1 2-2Z" />,
  video: CAMERA,
  videoOff: <>{CAMERA}{CROSSED}</>,
  microphone: MICROPHONE,
  microphoneOff: <>{MICROPHONE}{CROSSED}</>,
  end: <path d="M3 15.5v-1.3c0-1 .5-1.9 1.3-2.5a13 13 0 0 1 15.4 0c.8.6 1.3 1.5 1.3 2.5v1.3a1.5 1.5 0 0 1-1.5 1.5h-2a1.5 1.5 0 0 1-1.5-1.5v-1.6a11 11 0 0 0-8 0v1.6A1.5 1.5 0 0 1 6.5 17h-2A1.5 1.5 0 0 1 3 15.5Z" />,
  send: <path d="M4 12 20 4l-4 16-3.5-6.5L4 12Zm8.5 1.5L20 4" />,
};
function Icon({ name }: { name: keyof typeof SIGNS }): ReactNode {
  // The paper plane flies the way the text runs.
  return (
    <svg aria-hidden viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={`size-5 shrink-0 ${name === "send" ? "rtl:-scale-x-100" : ""}`}>
      {SIGNS[name]}
    </svg>
  );
}
