"use client";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type ButtonHTMLAttributes, type FormEvent, type ReactNode, type RefObject } from "react";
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
  /** The step below opens the user's camera, shown or not. The user's own picture in a video call gives it back for that long. */
  taken: boolean;
  /** The assistant leads and nothing else is on the page, so it fills it. */
  alone?: boolean;
  /** The assistant has opened something below it. On a phone it makes room for that, as it does for a step that films. */
  opened?: boolean;
}
/** What every kind of session is given to draw itself. */
interface Part {
  call: Call;
  /** Beside the step or alone on the page, with room of its own. Otherwise above the step, where every line counts. */
  wide: boolean;
  /** The change to another kind, or null where there is none. */
  modes: ReactNode;
  /** Makes it small, on a phone. */
  fold: (() => void) | null;
}

/** Someone who ended the assistant does not get it back by loading the page again. Per tab, so it is gone with the visit. */
const LEFT = "kyc_assistant_left_";
const STAYS_AWAY = ["ended", "blocked", "limit"];

/** Whether the assistant has anything to show, so that the page can give it its place. */
export const assistantShown = (call: Pick<Call, "phase" | "note">, offer: CallOffer | null): boolean => call.phase !== "off" || Boolean(offer?.ready) || call.note !== null;

/** As wide as a computer: the assistant stands beside the step. Tailwind's `lg`. */
const WIDE = "(min-width: 64rem)";
const watchWidth = (changed: () => void): (() => void) => {
  const query = window.matchMedia(WIDE);
  query.addEventListener("change", changed);
  return () => query.removeEventListener("change", changed);
};
const useWide = (): boolean => useSyncExternalStore(watchWidth, () => window.matchMedia(WIDE).matches, () => true);

/** The large assistant has left the screen because the page was scrolled. Its small bar then comes to the top. */
function useAway(place: RefObject<HTMLElement | null>, on: boolean): boolean {
  const [away, setAway] = useState(false);
  useEffect(() => {
    const element = place.current;
    if (!on || !element || typeof IntersectionObserver === "undefined") return;
    const watcher = new IntersectionObserver(([seen]) => { if (seen) setAway(!seen.isIntersecting && seen.boundingClientRect.bottom <= 0); });
    watcher.observe(element);
    return () => watcher.disconnect();
  }, [on, place]);
  return on && away;
}

/**
 * The AI assistant. It leads the verification: alone on the page, or beside what it has opened there. Chat, voice call and video call each have a screen of their own, and each is a session of its own:
 * the one the platform asked for starts by itself, and a press on another one changes to it.
 */
export function Assistant({ call, offer, caseId, filming, taken, alone = false, opened = false }: AssistantProps): ReactNode {
  const { t, language } = useI18n();
  const wide = useWide();
  const [asking, setAsking] = useState<SessionMode | null>(null);
  const [reading, setReading] = useState<SessionMode | null>(null);
  // On a phone: made small by the user, or made large although something below it needs the room. The second lasts as long as that does.
  const below = filming || opened;
  const [folded, setFolded] = useState(false);
  const [lifted, setLifted] = useState(false);
  const [was, setWas] = useState(below);
  if (was !== below) {
    setWas(below);
    setLifted(false);
  }
  const [mirror, setMirror] = useState(true);
  const place = useRef<HTMLElement>(null);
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

  // With the page to itself it has room on a phone too, and nothing to make room for.
  const roomy = wide || alone;
  const small = !roomy && (below ? !lifted : folded);
  const away = useAway(place, !roomy && !small && phase !== "off");
  const resize = (large: boolean): void => (below ? setLifted(large) : setFolded(!large));

  const recording = asking && offer?.modes.find((m) => m.mode === asking)?.recording;
  const question = asking && recording ? <RecordingQuestion mode={asking} recording={recording} agree={(terms) => begin(asking, terms)} close={() => setAsking(null)} /> : null;

  if (phase === "off") {
    if (!offer?.ready && !note) return null;
    const usable = offer?.ready && note !== "limit" ? offer : null;
    return (
      <section aria-label={t("assistant.title")} className="px-3 pb-3 lg:p-0">
        <div className="stage grid gap-3 rounded-3xl p-3.5 lg:gap-4 lg:p-5">
          <div className="flex items-center gap-3">
            <Orb state="idle" className="size-10 lg:size-12" />
            <div className="grid min-w-0 gap-0.5 leading-snug">
              <h2 className="font-bold lg:text-lg">{t("assistant.title")}</h2>
              {note ? <p role={note === "ended" ? "note" : "alert"} className={`text-sm ${note === "ended" ? "text-soft" : "text-warn"}`}>{t(`call.${note}`)}</p>
                : <p className="text-sm text-soft">{t("assistant.choose")}</p>}
            </div>
          </div>
          {usable ? (
            <>
              {/* Whoever has not agreed to the assistant yet reads first what it does with their words. */}
              <Modes call={call} offer={usable} choose={usable.agreed ? choose : setReading} look="tiles" />
              <details className="text-sm">
                <summary className="cursor-pointer text-soft">{t("assistant.about")}</summary>
                <div className="pt-2"><AssistantTerms offer={usable} /></div>
              </details>
            </>
          ) : null}
        </div>
        {reading && usable ? (
          <Dialog title={t("assistant.title")} close={t("close")} onClose={() => setReading(null)}>
            <AssistantTerms offer={usable} />
            <Button onClick={() => { setReading(null); choose(reading); }}>{t(`privacy.start.${reading}`)}</Button>
          </Dialog>
        ) : null}
        {question}
      </section>
    );
  }

  // A step that films has the user's attention: there the kind of session is not changed.
  const modes = offer && offer.modes.length > 1 && !filming ? <Modes call={call} offer={offer} choose={choose} look={roomy ? "tabs" : "signs"} /> : null;
  const part: Part = { call, wide: roomy, modes, fold: roomy ? null : () => resize(false) };
  // As high as the screen leaves: beside a step, under the page's head; alone, also above the little that stays below it.
  const height = alone ? (wide ? "h-[calc(100dvh-11.25rem)] max-h-[50rem] min-h-[30rem]" : "h-[calc(100dvh-8.5rem)] min-h-[26rem]") : wide ? "h-[calc(100dvh-7.5rem)] max-h-[46rem] min-h-[30rem]" : "";
  return (
    <section ref={place} aria-label={t("assistant.title")} className={`px-3 pb-3 lg:p-0 ${small ? "sticky top-0 z-10 bg-bg/80 pt-2 backdrop-blur-md" : ""}`}>
      {small ? <Bar call={call} open={() => resize(true)} /> : (
        <div inert={away} className={`stage flex flex-col gap-2 rounded-3xl p-2 lg:gap-3 lg:rounded-[1.75rem] lg:p-3 ${height}`}>
          {/* The other kind was asked for and the microphone was refused. What runs goes on. */}
          {note ? <p role="alert" className="rounded-xl bg-warn/15 px-3 py-2 text-sm text-warn">{t(`call.${note}`)}</p> : null}
          {call.mode === "chat" ? <Chat {...part} /> : call.mode === "video" ? <VideoCall {...part} taken={taken || filming} mirror={mirror} setMirror={setMirror} /> : <VoiceCall {...part} />}
        </div>
      )}
      {away ? <div className="drop fixed inset-x-3 top-2 z-20"><Bar call={call} open={() => place.current?.scrollIntoView({ behavior: "smooth", block: "start" })} /></div> : null}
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
      <li>{t(offer.knows ? "assistant.details.known" : "assistant.details.hidden")}</li>
      <li>{t(offer.watches ? "assistant.camera.watched" : "assistant.camera.unseen")}</li>
      {offer.modes.map(({ mode }) => <li key={mode}>{t(`assistant.services.${mode}`)}</li>)}
      <li>{t(offer.modes.some((m) => m.recording) ? "record.ask" : "record.never")}</li>
      <li>{t("assistant.optional")} {t("assistant.change")}</li>
    </ul>
  );
}

const LOOK = {
  /** Before a session: one large field for each kind. */
  tiles: { group: "grid auto-cols-fr grid-flow-col gap-2", button: "glass min-h-11 gap-2 rounded-2xl px-2 text-xs lg:flex-col lg:py-3.5 lg:text-sm", on: "", off: "hover:bg-white/12", name: "" },
  /** Beside the step: a row of names. */
  tabs: { group: "glass grid auto-cols-fr grid-flow-col gap-1 rounded-2xl p-1", button: "min-h-10 gap-1.5 rounded-xl px-1.5 text-[0.8125rem] whitespace-nowrap", on: "bg-main text-on-main", off: "text-soft hover:bg-white/10 hover:text-ink", name: "" },
  /** Above the step: the signs only, as in any messenger. A wider screen has room for the names. */
  signs: { group: "glass flex gap-1 rounded-full p-1", button: "size-10 gap-2 rounded-full sm:w-auto sm:px-3.5 sm:text-sm", on: "bg-main text-on-main", off: "text-soft hover:bg-white/10 hover:text-ink", name: "sr-only sm:not-sr-only" },
};
function Modes({ call, offer, choose, look }: { call: Call; offer: CallOffer; choose: (mode: SessionMode) => void; look: keyof typeof LOOK }): ReactNode {
  const { t } = useI18n();
  const style = LOOK[look];
  return (
    <div role="group" aria-label={t("assistant.modes")} className={style.group}>
      {offer.modes.map(({ mode }) => {
        const on = call.phase !== "off" && call.mode === mode && !call.pending;
        const coming = call.pending === mode;
        return (
          <button
            key={mode} type="button" aria-pressed={on} aria-busy={coming || undefined} disabled={mode !== "chat" && call.quiet} onClick={() => choose(mode)}
            className={`flex cursor-pointer items-center justify-center font-semibold transition-colors disabled:cursor-default disabled:opacity-50 ${style.button} ${on ? style.on : coming ? "animate-pulse bg-white/15 text-ink" : style.off}`}
          >
            {look === "tiles" ? <span className="grid place-items-center text-main lg:size-11 lg:rounded-full lg:bg-main/15"><Icon name={mode} /></span> : <Icon name={mode} />}
            <span className={style.name}>{t(`mode.${mode}`)}</span>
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

// ---- What a session says about itself

type Doing = "waiting" | Call["officer"];
/** In a video call it waits for its face before the first word, and does not hear the user yet. */
const doing = (call: Call): Doing => {
  if (call.phase !== "live") return "waiting";
  return call.mode === "video" && call.video === "starting" && call.officer === "listening" && !call.caption ? "waiting" : call.officer;
};
/** In words. Above the step there is room for one word; the picture or the light says whose it is. */
function useSaid(call: Call, wide: boolean): string {
  const { t } = useI18n();
  const now = doing(call);
  return t(now === "waiting" ? "call.connecting" : wide ? `call.${now}` : `state.${now}`);
}
/** The end of a long text, from the start of a word: in one line there is room for the newest words only. */
const tail = (text: string, length = 70): string => (text.length <= length ? text : `…${text.slice(text.indexOf(" ", text.length - length) + 1)}`);
/** More than fits in the small bar on a phone. Such a line is held at its end, so that what is cut off is its beginning. */
const LONG = 30;

// ---- Small, on a phone: one line that stays in reach

function Bar({ call, open }: { call: Call; open: () => void }): ReactNode {
  const { t } = useI18n();
  const chat = call.mode === "chat";
  const now = doing(call);
  const said = useSaid(call, false);
  const writing = chat && now !== "waiting" && now !== "listening";
  const words = chat ? call.messages.filter((m) => !m.mine).at(-1)?.text : call.phase === "live" ? call.caption : "";
  return (
    <div className="grid gap-1.5">
      <div className="stage flex items-center gap-2.5 rounded-2xl p-2">
        {call.mode === "video" && call.picture ? <Picture track={call.picture} label={t("video.label")} className="size-11 shrink-0 rounded-full object-cover" /> : <Orb state={now} className="size-11" />}
        <div className="grid min-w-0 flex-1 leading-tight">
          <p className="flex items-center gap-2 text-sm font-semibold">
            <span role="status" className="truncate">{chat && now !== "waiting" ? t(writing ? "chat.typing" : "assistant.title") : said}</span>
            {chat ? null : <Clock since={call.since} />}
          </p>
          {words ? <p dir="auto" className={`flex overflow-hidden text-xs whitespace-nowrap text-soft ${words.length > LONG ? "justify-end" : ""}`}><span>{tail(words)}</span></p> : null}
        </div>
        <Recorded call={call} />
        {chat ? null : <Mute call={call} small />}
        <Round small label={t(chat ? "chat.end" : "call.end")} tone="bad" onClick={call.end}><Icon name={chat ? "close" : "end"} /></Round>
        <Round small label={t("assistant.larger")} tone="plain" onClick={open}><Icon name="down" /></Round>
      </div>
      <Sound call={call} />
      <Remarks call={call} />
    </div>
  );
}

// ---- Voice call

function VoiceCall({ call, wide, modes, fold }: Part): ReactNode {
  const { t } = useI18n();
  const now = doing(call);
  const state = useSaid(call, wide);
  if (wide) {
    return (
      <>
        {modes}
        <div className="relative grid min-h-0 flex-1 place-items-center overflow-hidden rounded-3xl bg-black/25">
          <Top call={call} fold={fold} />
          <div className="grid justify-items-center gap-6 px-6 pb-16 text-center">
            <Orb state={now} waves className="size-40" />
            <p role="status" className="text-lg font-semibold">{state}</p>
          </div>
          <Caption call={call} className="subtitles absolute inset-x-0 bottom-0 max-h-44 px-5 pt-10 pb-24 text-center" />
          <div className="absolute inset-x-0 bottom-4 flex justify-center"><div className="glass flex items-center gap-3 rounded-full p-2"><Mute call={call} /><End call={call} /></div></div>
        </div>
        <Sound call={call} />
        <Remarks call={call} />
      </>
    );
  }
  return (
    <>
      <div className="relative flex items-center gap-4 rounded-2xl bg-white/6 p-4">
        <Orb state={now} waves className="size-16" />
        <div className="grid min-w-0 flex-1 gap-1">
          <p role="status" className="truncate pe-10 text-lg font-semibold">{state}</p>
          <p className="flex min-h-6 items-center gap-2.5 text-soft"><Clock since={call.since} /><Signal state={call.connection} label={t(`connection.${call.connection}`)} /><Recorded call={call} /></p>
          <Caption call={call} className="max-h-[3.75rem] text-sm leading-5 text-soft" />
        </div>
        <div className="absolute end-2.5 top-2.5"><Fold fold={fold} /></div>
      </div>
      <Sound call={call} />
      <Remarks call={call} />
      <div className="flex items-center gap-2">{modes}<span className="flex-1" /><Mute call={call} /><End call={call} /></div>
    </>
  );
}

// ---- Video call

/** Small: it is only there so that the user sees themselves, as in any video call. It is never sent and never recorded. */
const openPreview = (): Promise<MediaStream> => {
  if (!navigator.mediaDevices) return Promise.reject(new Error("No camera"));
  return navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: "user" }, width: { ideal: 320 }, height: { ideal: 240 } } });
};

function VideoCall({ call, wide, modes, fold, taken, mirror, setMirror }: Part & { taken: boolean; mirror: boolean; setMirror: (on: boolean) => void }): ReactNode {
  const { t } = useI18n();
  // A step that opens the camera needs it for itself. A phone gives it to one user at a time, and a computer gives
  // a second one the size of this small picture: the check of the camera then found every camera too weak.
  const { video: own, state: camera } = useCamera("user", mirror && !taken, openPreview);
  const now = doing(call);
  const state = useSaid(call, wide);
  const again = call.phase === "live" && call.video === "off" && call.videoNote !== "limit";
  const controls = (
    <>
      <Mute call={call} />
      {taken ? null : (
        <Round label={t(mirror ? "video.camera.off" : "video.camera.on")} tone={mirror ? "plain" : "on"} aria-pressed={!mirror} onClick={() => setMirror(!mirror)}>
          <Icon name={mirror ? "video" : "videoOff"} />
        </Round>
      )}
      <End call={call} />
    </>
  );
  return (
    <>
      {wide ? modes : null}
      <div className={`relative overflow-hidden bg-black ${wide ? "min-h-0 flex-1 rounded-3xl" : "h-[38dvh] max-h-96 min-h-60 rounded-2xl"}`}>
        {call.picture ? <Picture track={call.picture} label={t("video.label")} className="size-full object-cover" /> : (
          <div className="grid size-full place-content-center justify-items-center gap-4 px-6 pb-16 text-center text-sm">
            <Orb state={now} waves className={wide ? "size-32" : "size-20"} />
            {call.video === "starting" ? <p role="status" className="text-soft">{t("video.starting")}</p> : null}
            {again ? <Button small kind="plain" onClick={call.show}>{t("video.show")}</Button> : null}
          </div>
        )}
        <Top call={call} state={state} fold={fold} />
        <div className={`absolute start-2.5 top-13 grid justify-items-start gap-1.5 ${wide ? "end-32" : "end-22"}`}><Remarks call={call} /></div>
        {/* The user's own picture. It goes from the camera to this corner and nowhere else. */}
        {taken ? null : <video ref={own} autoPlay playsInline muted aria-label={t("video.self")} className={`absolute end-2.5 top-13 aspect-[3/4] -scale-x-100 rounded-xl border border-white/50 bg-black object-cover shadow-lg ${wide ? "w-24" : "w-16"} ${mirror && camera === "ready" ? "" : "hidden"}`} />}
        <Caption call={call} className={`subtitles absolute inset-x-0 bottom-0 px-4 pt-8 text-center text-sm ${wide ? "max-h-44 pb-24" : "max-h-36 pb-[4.5rem]"}`} />
        {/* As in any video call, what is pressed lies over the picture. */}
        {wide ? <div className="absolute inset-x-0 bottom-4 flex justify-center"><div className="glass flex items-center gap-3 rounded-full p-2">{controls}</div></div>
          : <div className="absolute inset-x-2 bottom-2 flex items-center gap-2">{modes}<span className="flex-1" />{controls}</div>}
      </div>
      <Sound call={call} />
      {taken ? null : (
        <p className="flex items-center justify-center gap-1.5 px-2 text-center text-xs leading-snug text-soft">
          <Icon name="lock" small />{t(mirror && camera === "blocked" ? "video.self.blocked" : "video.self.note")}
        </p>
      )}
    </>
  );
}

/** Only ever the live picture. When it is gone, the assistant's sign takes its place. */
function Picture({ track, label, className }: { track: RemoteTrack; label: string; className: string }): ReactNode {
  const video = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const element = video.current!;
    track.attach(element);
    return () => void track.detach(element);
  }, [track]);
  return <video ref={video} autoPlay playsInline muted aria-label={label} className={className} />;
}

// ---- Chat

function Chat({ call, wide, modes, fold }: Part): ReactNode {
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
  const end = <Button small kind="bad" onClick={call.end}>{t("chat.end")}</Button>;
  return (
    <>
      {wide ? modes : null}
      <div className="flex items-center gap-2.5 px-1 pt-1">
        <Orb state={live ? call.officer : "waiting"} className="size-9" />
        <div className="grid min-w-0 flex-1 leading-tight">
          <p className="truncate text-sm font-semibold">{t("assistant.title")}</p>
          <p role="status" className="truncate text-xs text-soft">{live ? (writing ? t("chat.typing") : "") : t("call.connecting")}</p>
        </div>
        <Signal state={call.connection} label={t(`connection.${call.connection}`)} />
        {wide ? end : <Fold fold={fold} />}
      </div>
      {call.connection === "good" ? null : <p aria-hidden className="px-1 text-sm text-warn">{t(`connection.${call.connection}`)}</p>}
      <ol ref={list} role="log" aria-label={t("mode.chat")} className={`grid content-start gap-2 overflow-y-auto rounded-2xl bg-black/25 p-3 ${wide ? "min-h-0 flex-1" : "h-[min(34dvh,17rem)]"}`}>
        {messages.length ? null : <li className="text-sm text-soft">{t("chat.empty")}</li>}
        {messages.map((m) => (
          <li key={m.id} dir="auto" className={`max-w-[85%] rounded-2xl px-3.5 py-2 text-sm break-words whitespace-pre-wrap ${m.mine ? "justify-self-end rounded-ee-md bg-main text-on-main" : "justify-self-start rounded-es-md bg-white/10"}`}>{m.text}</li>
        ))}
        {live && call.officer === "thinking" ? (
          <li aria-hidden className="flex gap-1 justify-self-start rounded-2xl rounded-es-md bg-white/10 px-3.5 py-3.5">
            {[0, 1, 2].map((i) => <span key={i} className="size-1.5 animate-bounce rounded-full bg-soft" style={{ animationDelay: `${i * 150}ms` }} />)}
          </li>
        ) : null}
      </ol>
      <form onSubmit={submit} className="flex items-center gap-2">
        <input
          value={text} onChange={(e) => setText(e.target.value)} maxLength={MESSAGE_LENGTH} disabled={!live} dir="auto" enterKeyHint="send" autoComplete="off"
          aria-label={t("chat.placeholder")} placeholder={t("chat.placeholder")} className="glass min-h-12 w-full min-w-0 flex-1 rounded-full px-4 text-ink placeholder:text-soft disabled:opacity-50"
        />
        <Round type="submit" label={t("chat.send")} tone="main" disabled={!live || !text.trim()}><Icon name="send" /></Round>
      </form>
      {wide ? null : <div className="flex items-center gap-2">{modes}<span className="flex-1" />{end}</div>}
    </>
  );
}

// ---- Shared by the sessions

/** Over the picture: what the assistant does and for how long, and how the call itself is. */
function Top({ call, state, fold }: { call: Call; state?: string; fold: (() => void) | null }): ReactNode {
  const { t } = useI18n();
  const now = doing(call);
  return (
    <div className="absolute inset-x-0 top-0 flex items-start justify-between gap-2 p-2.5">
      {state || call.since !== null ? (
        <p className="glass flex h-8 min-w-0 items-center gap-2 rounded-full px-3 text-xs font-medium">
          {now === "speaking" ? <Waves moving small /> : now === "listening" ? <span aria-hidden className="size-2 shrink-0 rounded-full bg-main shadow-[0_0_0_3px_rgb(45_212_191/0.25)]" /> : <span aria-hidden className="size-3 shrink-0 animate-spin rounded-full border-2 border-white/30 border-t-white" />}
          {state ? <span role="status" className="truncate">{state}</span> : null}
          <Clock since={call.since} />
        </p>
      ) : <span />}
      <div className="flex shrink-0 items-center gap-1.5">
        <Recorded call={call} />
        <span className="glass grid h-8 place-items-center rounded-full px-2.5"><Signal state={call.connection} label={t(`connection.${call.connection}`)} /></span>
        <Fold fold={fold} />
      </div>
    </div>
  );
}

function Fold({ fold }: { fold: (() => void) | null }): ReactNode {
  const { t } = useI18n();
  return fold ? <Round tiny label={t("assistant.smaller")} tone="plain" onClick={fold}><Icon name="up" /></Round> : null;
}

function Mute({ call, small }: { call: Call; small?: boolean }): ReactNode {
  const { t } = useI18n();
  return (
    <Round small={small} label={t(call.muted ? "call.unmute" : "call.mute")} tone={call.muted ? "on" : "plain"} aria-pressed={call.muted} disabled={call.phase !== "live" || call.quiet} onClick={call.mute}>
      <Icon name={call.muted ? "microphoneOff" : "microphone"} />
    </Round>
  );
}

function End({ call }: { call: Call }): ReactNode {
  const { t } = useI18n();
  return <Round label={t("call.end")} tone="bad" onClick={call.end}><Icon name="end" /></Round>;
}

/** The browser wants a press before it plays sound. Without it the user would hear nothing, so it cannot be missed. */
function Sound({ call }: { call: Call }): ReactNode {
  const { t } = useI18n();
  return call.phase === "live" && call.silent ? <Button className="w-full gap-2" onClick={call.unsilence}><Icon name="sound" />{t("call.sound")}</Button> : null;
}

function Recorded({ call }: { call: Call }): ReactNode {
  const { t } = useI18n();
  if (call.recording !== "on") return null;
  return <span className="glass inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full px-2.5 text-xs font-semibold text-bad"><span aria-hidden className="size-2 animate-pulse rounded-full bg-bad" />{t("record.on")}</span>;
}

/** What is not as it should be. Each line is short and goes away by itself. */
function Remarks({ call }: { call: Call }): ReactNode {
  const { t } = useI18n();
  const line = "glass rounded-xl px-3 py-1.5 text-xs leading-snug";
  return (
    <>
      {call.recording === "waiting" || call.recording === "missing" ? <p role="status" className={`${line} ${call.recording === "missing" ? "text-warn" : "text-soft"}`}>{t(`record.${call.recording}`)}</p> : null}
      {call.connection === "good" ? null : <p aria-hidden className={`${line} text-warn`}>{t(`connection.${call.connection}`)}</p>}
      {call.videoNote ? <p role="status" className={`${line} text-warn`}>{t(`video.${call.videoNote}`)}</p> : null}
    </>
  );
}

/** Not a live region: a screen reader would talk over the assistant's voice, which says the same. The newest words stay in view. */
function Caption({ call, className }: { call: Call; className: string }): ReactNode {
  return call.phase === "live" && call.caption ? <p dir="auto" className={`flex flex-col justify-end overflow-hidden ${className}`}><span>{call.caption}</span></p> : null;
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
  return <time role="timer" aria-label={t("call.duration")} dir="ltr" className="shrink-0 font-mono text-sm tabular-nums">{two(Math.floor(seconds / 60))}:{two(seconds % 60)}</time>;
}

const TONE = {
  plain: "glass text-ink hover:bg-white/15",
  on: "bg-white text-slate-900",
  main: "bg-main text-on-main",
  bad: "bg-red-500 text-white shadow-[0_0_1.25rem_rgb(239_68_68/0.45)] hover:bg-red-400",
};
/** A round button with a sign on it, as in any call. Its name is for screen readers and for the pointer. */
function Round({ label, tone, small, tiny, children, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { label: string; tone: keyof typeof TONE; small?: boolean | undefined; tiny?: boolean }): ReactNode {
  return (
    <button type="button" aria-label={label} title={label} {...rest} className={`grid shrink-0 cursor-pointer place-items-center rounded-full transition-colors disabled:cursor-default disabled:opacity-50 ${tiny ? "size-8" : small ? "size-10" : "size-12"} ${TONE[tone]}`}>
      {children}
    </button>
  );
}

/** The assistant without a face: a light that moves with what it does. */
function Orb({ state, waves, className }: { state: Doing | "idle"; waves?: boolean; className: string }): ReactNode {
  return (
    <span aria-hidden data-state={state} className={`orb ${className}`}>
      <i className="orb-ring" /><i className="orb-ring" /><i className="orb-core" /><i className="orb-turn" />
      {waves && state === "speaking" ? <Waves moving light /> : null}
    </span>
  );
}

const HEIGHTS = ["h-2", "h-4", "h-6", "h-4", "h-2"];
function Waves({ moving, small, light }: { moving: boolean; small?: boolean; light?: boolean }): ReactNode {
  return (
    <span aria-hidden className={`relative flex shrink-0 items-center ${small ? "h-4 scale-[0.6] gap-1" : "h-6 gap-1"}`}>
      {HEIGHTS.map((height, i) => <span key={i} className={`w-1 rounded-full ${light ? "bg-white" : "bg-main"} ${moving ? `wave ${height}` : "h-1.5"}`} style={{ animationDelay: `${i * 120}ms` }} />)}
    </span>
  );
}

const BARS = { good: 3, weak: 1, lost: 0 };
function Signal({ state, label }: { state: Call["connection"]; label: string }): ReactNode {
  return (
    <span role="img" aria-label={label} title={label} dir="ltr" className="flex h-4 shrink-0 items-end gap-0.5">
      {["h-1.5", "h-2.5", "h-4"].map((height, i) => <span key={height} className={`w-1 rounded-sm ${height} ${i < BARS[state] ? (state === "good" ? "bg-main" : "bg-warn") : "bg-white/25"}`} />)}
    </span>
  );
}

const CAMERA = <><rect x="3" y="6" width="12" height="12" rx="2.5" /><path d="m15 10.5 6-3.5v10l-6-3.5" /></>;
const MICROPHONE = <><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21" /></>;
const CROSSED = <path d="m4 4 16 16" />;
/** Drawn here: the page loads no set of icons for a dozen signs. */
const SIGNS = {
  chat: <path d="M20.5 11.5a8 8 0 0 1-11.8 7L4 19.5l1.2-4.2a8 8 0 1 1 15.3-3.8Z" />,
  voice: <path d="M5 4h3.2l1.8 4.5-2.3 1.5a11 11 0 0 0 6.3 6.3l1.5-2.3 4.5 1.8V19a2 2 0 0 1-2 2A15 15 0 0 1 3 6a2 2 0 0 1 2-2Z" />,
  video: CAMERA,
  videoOff: <>{CAMERA}{CROSSED}</>,
  microphone: MICROPHONE,
  microphoneOff: <>{MICROPHONE}{CROSSED}</>,
  end: <path d="M3 15.5v-1.3c0-1 .5-1.9 1.3-2.5a13 13 0 0 1 15.4 0c.8.6 1.3 1.5 1.3 2.5v1.3a1.5 1.5 0 0 1-1.5 1.5h-2a1.5 1.5 0 0 1-1.5-1.5v-1.6a11 11 0 0 0-8 0v1.6A1.5 1.5 0 0 1 6.5 17h-2A1.5 1.5 0 0 1 3 15.5Z" />,
  send: <path d="M4 12 20 4l-4 16-3.5-6.5L4 12Zm8.5 1.5L20 4" />,
  close: <path d="m6 6 12 12M18 6 6 18" />,
  up: <path d="m6 14.5 6-6 6 6" />,
  down: <path d="m6 9.5 6 6 6-6" />,
  lock: <><rect x="5" y="11" width="14" height="9" rx="2" /><path d="M8 11V8a4 4 0 0 1 8 0v3" /></>,
  sound: <path d="M4 10v4h3.5L12 18V6l-4.5 4H4Zm11.5-1.5a5 5 0 0 1 0 7M18 6a8.5 8.5 0 0 1 0 12" />,
};
function Icon({ name, small }: { name: keyof typeof SIGNS; small?: boolean }): ReactNode {
  // The paper plane flies the way the text runs.
  return (
    <svg aria-hidden viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={`shrink-0 ${small ? "size-3.5" : "size-5"} ${name === "send" ? "rtl:-scale-x-100" : ""}`}>
      {SIGNS[name]}
    </svg>
  );
}
