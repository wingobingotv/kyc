"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import type { LocalAudioTrack, RemoteTrack, Room, RoomEvent } from "livekit-client";
import { asFailure, useApi } from "@kyc/ui/api";
import type { SessionMode } from "@/types";

/** The officer is started when the room is made. If it has not come by then, it will not. */
const OFFICER_JOINS_WITHIN = 15_000;
/** The recorder starts with the call, or again after a failure. After this the user is told that there is none. */
const RECORDER_JOINS_WITHIN = 10_000;
/** What the server sends into the room when something about the verification has changed. Must match CHANGED in apps/api/src/adapters/rooms.ts. */
const CHANGED = "kyc.changed";
/** Of a typed message. The officer reads no more than twice this. */
export const MESSAGE_LENGTH = 500;

/** Why there is no session now, or why the one that was asked for did not come. Each has a text, `call.<reason>`. */
export type CallNote = "ended" | "failed" | "blocked" | "limit" | "changed";
/** Why the officer has no face now, although this is a video call. Each has a text, `video.<reason>`. */
export type VideoNote = "gone" | "network" | "limit";
export interface Message {
  id: number;
  mine: boolean;
  text: string;
}
/** What a session begins with. */
export interface Start {
  language: string;
  /** The terms of the recording that the user has agreed to, or null. */
  agreed: string | null;
  /** How long the connection may be weak before the face gives way. */
  weakSeconds: number;
}
export interface Call {
  phase: "off" | "connecting" | "live";
  /** The session that is open or being opened. */
  mode: SessionMode | null;
  /** Asked for while another session runs, and not open yet. */
  pending: SessionMode | null;
  note: CallNote | null;
  /** What the officer is doing, from its own room attribute. */
  officer: "listening" | "thinking" | "speaking";
  /** What the officer is saying, in a call. */
  caption: string;
  /** What was written, in a chat. */
  messages: Message[];
  /** When the officer came, for the clock. */
  since: number | null;
  muted: boolean;
  /** The browser wants a press before it plays sound. */
  silent: boolean;
  /** The user is being filmed: no sound either way, and no call can begin. */
  quiet: boolean;
  /** `good` until the media server says otherwise. */
  connection: "good" | "weak" | "lost";
  video: "off" | "starting" | "on";
  /** The officer's moving picture, once it may be shown. */
  picture: RemoteTrack | null;
  videoNote: VideoNote | null;
  /** `on` only while a recorder is really in one of the rooms: the media server says so, not our own plan. */
  recording: "none" | "waiting" | "on" | "missing";
  /** Another number each time the server says that the verification has changed: the officer opened or closed something. The page then asks what. */
  changed: number;
  /** Opens a session of this kind. One that is open gives way to it: each kind is a session of its own. */
  start: (mode: SessionMode, how: Start) => void;
  /** In a chat. */
  send: (text: string) => void;
  /** Brings the officer's picture back after it was lost. */
  show: () => void;
  mute: () => void;
  unsilence: () => void;
  end: () => void;
  /** While the user is filmed, the officer hears nothing and is not heard: its voice must not be in that film. */
  hush: (quiet: boolean) => void;
  /** A second line from the open microphone, or null. Some phones give a page only one microphone. */
  borrow: () => MediaStreamTrack | null;
}
type State = Omit<Call, "start" | "send" | "show" | "mute" | "unsilence" | "end" | "hush" | "borrow">;
/** The face has a room of its own, because its maker must not hear the user. */
interface Face {
  room?: Room;
  picture?: RemoteTrack;
}
interface Running extends Start {
  mode: SessionMode;
  room?: Room;
  microphone?: LocalAudioTrack;
  face?: Face;
  /** Of the call's room and of the face's. */
  quality: Map<Room, State["connection"]>;
  weak?: ReturnType<typeof setTimeout>;
  late?: ReturnType<typeof setTimeout>;
  unrecorded?: ReturnType<typeof setTimeout>;
  /** What the officer's voice comes out of. */
  sounds: Set<HTMLMediaElement>;
  /** The session this one takes the place of. It stays until the server has made the new one, so the server knows that the user only changed. */
  before?: Running | undefined;
}
const QUIET: State = {
  phase: "off", mode: null, pending: null, note: null, officer: "listening", caption: "", messages: [], since: null, muted: false, silent: false, quiet: false,
  connection: "good", video: "off", picture: null, videoNote: null, recording: "none", changed: 0,
};
const NO_FACE = { video: "off", picture: null } as const;

function shut(call: Running | undefined): void {
  if (!call) return;
  clearTimeout(call.weak);
  clearTimeout(call.late);
  clearTimeout(call.unrecorded);
  call.microphone?.stop();
  for (const sound of call.sounds) sound.remove();
  void call.room?.disconnect();
  void call.face?.room?.disconnect();
  shut(call.before);
  call.before = undefined;
}

/**
 * The session with the AI assistant: a chat, a voice call or a video call. While it runs the assistant leads, and the page shows of a step what
 * the assistant has opened. It never touches the steps themselves: when it fails or ends, the page shows them as it does without it, and nothing is lost.
 * It is held by the page and not by a step, so it goes on while the steps change.
 */
export function useCall(): Call {
  const api = useApi();
  const [state, setState] = useState<State>(QUIET);
  // The session that counts. Everything an older one still reports is ignored.
  const current = useRef<Running | null>(null);
  // Asked for, and still waiting for the microphone. The session that counts goes on until then.
  const next = useRef<Running | null>(null);
  // The server must have heard of an end before it hears of a new start, or it would end the new one.
  const ending = useRef<Promise<unknown>>(Promise.resolve());
  const hushed = useRef(false);
  const wasMuted = useRef(false);
  const count = useRef(0);
  const play = useCallback((call: Running, track: RemoteTrack) => {
    const sound = track.attach();
    sound.muted = hushed.current;
    call.sounds.add(sound);
    document.body.append(sound);
  }, []);
  const hangUp = useCallback(() => {
    ending.current = api.post("/me/call/end").catch(() => undefined);
  }, [api]);

  const close = useCallback((note: CallNote | null) => {
    shut(current.current ?? undefined);
    current.current = null;
    const coming = next.current;
    setState((s) => (coming ? { ...QUIET, quiet: s.quiet, phase: "connecting", mode: coming.mode } : { ...QUIET, quiet: s.quiet, note }));
  }, []);
  useEffect(() => () => {
    next.current = null;
    shut(current.current ?? undefined);
    current.current = null;
  }, []);

  const look = useCallback((call: Running) => {
    if (current.current !== call) return;
    const on = [call.room, call.face?.room].some((room) => room?.isRecording);
    if (on || !call.agreed) {
      clearTimeout(call.unrecorded);
      call.unrecorded = undefined;
      return setState((s) => ({ ...s, recording: on ? "on" : "none" }));
    }
    if (call.unrecorded) return;
    setState((s) => ({ ...s, recording: "waiting" }));
    // The timer stays set, so that this is said once and not every time a room reports something.
    call.unrecorded = setTimeout(() => setState((s) => (current.current === call ? { ...s, recording: "missing" } : s)), RECORDER_JOINS_WITHIN);
  }, []);
  const drop = useCallback((call: Running, videoNote: VideoNote | null) => {
    const face = call.face;
    call.face = undefined;
    if (face?.room) call.quality.delete(face.room);
    void face?.room?.disconnect();
    if (current.current === call) setState((s) => ({ ...s, ...NO_FACE, videoNote }));
    look(call);
  }, [look]);

  /** How good the connection is. A face that stutters for long gives way to the voice, which needs far less. */
  const watch = useCallback((call: Running, room: Room, events: typeof RoomEvent) => {
    const rate = (now: State["connection"]): void => {
      if (current.current !== call || (room !== call.room && room !== call.face?.room)) return;
      call.quality.set(room, now);
      const all = [...call.quality.values()];
      const connection = all.includes("lost") ? "lost" : all.includes("weak") ? "weak" : "good";
      setState((s) => ({ ...s, connection }));
      if (connection === "good" || !call.face) {
        clearTimeout(call.weak);
        call.weak = undefined;
      } else {
        call.weak ??= setTimeout(() => {
          call.weak = undefined;
          if (!call.face) return;
          drop(call, "network");
          void api.post("/me/call/video", { on: false, reason: "NETWORK" }).catch(() => undefined);
        }, call.weakSeconds * 1000);
      }
    };
    room
      .on(events.ConnectionQualityChanged, (quality, who) => { if (who.isLocal) rate(quality === "poor" ? "weak" : quality === "lost" ? "lost" : "good"); })
      .on(events.Reconnecting, () => rate("lost"))
      .on(events.Reconnected, () => rate("good"))
      .on(events.RecordingStatusChanged, () => look(call))
      .on(events.AudioPlaybackStatusChanged, () => {
        if (current.current === call) setState((s) => ({ ...s, silent: [call.room, call.face?.room].some((r) => r && !r.canPlaybackAudio) }));
      });
  }, [api, drop, look]);

  const giveFace = useCallback((call: Running) => {
    if (call.face || call.mode !== "video") return;
    const face: Face = {};
    call.face = face;
    const wanted = (): boolean => current.current === call && call.face === face;
    setState((s) => ({ ...s, video: "starting", picture: null, videoNote: null }));
    void (async () => {
      const { Room, RoomEvent, Track } = await import("livekit-client");
      if (!wanted()) return;
      const ticket = await api.post<{ url: string; token: string }>("/me/call/video", { on: true });
      // Taken away meanwhile. The server may have heard that first, so it hears it again.
      if (!wanted()) return void (current.current === call && !call.face && api.post("/me/call/video", { on: false, reason: "NETWORK" }).catch(() => undefined));
      const room = new Room();
      face.room = room;
      const reveal = (): void => { if (wanted() && face.picture) setState((s) => ({ ...s, video: "on", picture: face.picture! })); };
      watch(call, room, RoomEvent);
      room
        .on(RoomEvent.TrackSubscribed, (track, _, from) => {
          if (from.identity !== "face" || !wanted()) return;
          if (track.kind === Track.Kind.Audio) return play(call, track);
          face.picture = track;
          // While the officer still speaks in the call, the lips would not move. The voice comes over at the next pause.
          setState((s) => (s.officer === "listening" ? { ...s, video: "on", picture: track } : s));
        })
        .on(RoomEvent.TrackUnsubscribed, (track) => { for (const element of track.detach()) if (track.kind === Track.Kind.Audio) element.remove(); })
        .on(RoomEvent.ActiveSpeakersChanged, (speakers) => { if (speakers.length) reveal(); })
        // The server closes this room when the time with video is over and when the face has failed.
        .on(RoomEvent.Disconnected, () => { if (wanted()) drop(call, "gone"); });
      await room.connect(ticket.url, ticket.token);
      if (!wanted()) return void room.disconnect();
      look(call);
    })().catch((err: unknown) => {
      if (!wanted()) return;
      drop(call, asFailure(err).code === "VIDEO_LIMIT" ? "limit" : "gone");
      void api.post("/me/call/video", { on: false, reason: "PROVIDER_FAILURE" }).catch(() => undefined);
    });
  }, [api, drop, look, play, watch]);

  const start = useCallback((mode: SessionMode, how: Start) => {
    // The officer's voice must not get into the film. A chat makes no sound.
    if (mode !== "chat" && hushed.current) return;
    if ((next.current ?? current.current)?.mode === mode) return;
    const call: Running = { ...how, mode, quality: new Map(), sounds: new Set() };
    next.current = call;
    const waiting = (): boolean => next.current === call;
    const alive = (): boolean => current.current === call;
    const change = (part: Partial<State>): void => { if (alive()) setState((s) => ({ ...s, ...part })); };
    /** From here on this is the session that counts. The one before it stays connected until the server has made this one. */
    const takeOver = (): void => {
      call.before = current.current ?? undefined;
      // Its rooms report nothing any more, so their timers would only say something false.
      clearTimeout(call.before?.late);
      next.current = null;
      current.current = call;
      setState((s) => ({ ...QUIET, quiet: s.quiet, phase: "connecting", mode }));
    };
    setState((s) => (current.current ? { ...s, pending: mode, note: null } : { ...QUIET, quiet: s.quiet, phase: "connecting", mode }));

    void (async () => {
      const { createLocalAudioTrack, Room, RoomEvent, Track } = await import("livekit-client");
      if (!waiting()) return;
      if (mode === "chat") takeOver();
      else {
        const open = (): Promise<LocalAudioTrack> => createLocalAudioTrack({ echoCancellation: true, noiseSuppression: true, autoGainControl: true });
        const held = current.current?.microphone;
        // Some phones give a page only one microphone, so the one in use is given back first. It was allowed, so it will be again.
        if (held) {
          held.stop();
          current.current!.microphone = undefined;
          takeOver();
        }
        let microphone: LocalAudioTrack;
        try {
          // The microphone first: a refusal must not use up one of the day's sessions, and it leaves a running chat as it is.
          microphone = await open();
        } catch {
          if (held ? alive() : waiting()) {
            next.current = null;
            if (held || !current.current) close("blocked");
            else setState((s) => ({ ...s, pending: null, note: "blocked" }));
          }
          return;
        }
        if (held ? !alive() : !waiting()) return microphone.stop();
        if (!held) takeOver();
        call.microphone = microphone;
        if (hushed.current) void microphone.mute();
      }

      await ending.current;
      if (!alive()) return;
      const ticket = await api.post<{ url: string; token: string }>("/me/call", { consent: true, language: how.language, recording: how.agreed, mode });
      shut(call.before);
      call.before = undefined;
      // Ended meanwhile: the server made the session only after it heard of the end.
      if (!alive()) return void (current.current === null && next.current === null && hangUp());
      const room = new Room();
      call.room = room;
      const arrived = (): void => {
        if (alive()) setState((s) => (s.phase === "live" ? s : { ...s, phase: "live", since: Date.now() }));
      };
      call.late = setTimeout(() => {
        if (!alive() || room.remoteParticipants.size) return;
        close("failed");
        hangUp();
      }, OFFICER_JOINS_WITHIN);

      watch(call, room, RoomEvent);
      room
        .on(RoomEvent.TrackSubscribed, (track) => { if (alive() && track.kind === Track.Kind.Audio) play(call, track); })
        .on(RoomEvent.TrackUnsubscribed, (track) => { for (const element of track.detach()) element.remove(); })
        .on(RoomEvent.ParticipantConnected, arrived)
        .on(RoomEvent.ParticipantAttributesChanged, (changed) => {
          const now = changed["lk.agent.state"];
          if (now !== "listening" && now !== "thinking" && now !== "speaking") return;
          change({ officer: now });
          // `thinking` too comes before a sentence that may still be said in the call.
          if (now === "listening" && call.face?.picture) change({ video: "on", picture: call.face.picture });
        })
        // Only the server: it has no sender. It says that something has changed and nothing else, so there is nothing here to believe.
        .on(RoomEvent.DataReceived, (_, from, __, topic) => { if (!from && topic === CHANGED && alive()) setState((s) => ({ ...s, changed: s.changed + 1 })); })
        // The officer left, or the room was closed. Which of the two makes no difference to the user.
        .on(RoomEvent.ParticipantDisconnected, () => { if (alive()) close("ended"); })
        .on(RoomEvent.Disconnected, () => { if (alive()) close("ended"); });
      room.registerTextStreamHandler("lk.transcription", (reader, from) => {
        if (from.identity === room.localParticipant.identity) return;
        void (async () => {
          let text = "";
          if (mode !== "chat") {
            for await (const piece of reader) change({ caption: (text += piece) });
            return;
          }
          // Each answer is a message of its own, and grows as it is written.
          const id = ++count.current;
          for await (const piece of reader) {
            text += piece;
            const now = text;
            if (now.trim() && alive()) setState((s) => ({ ...s, messages: s.messages.some((m) => m.id === id) ? s.messages.map((m) => (m.id === id ? { ...m, text: now } : m)) : [...s.messages, { id, mine: false, text: now }] }));
          }
        })().catch(() => undefined);
      });
      await room.connect(ticket.url, ticket.token);
      if (!alive()) return;
      if (call.microphone) await room.localParticipant.publishTrack(call.microphone);
      if (room.remoteParticipants.size) arrived();
      look(call);
      if (alive()) giveFace(call);
    })().catch((err: unknown) => {
      if (waiting()) {
        next.current = null;
        // The session that runs has nothing to do with it.
        if (current.current) return setState((s) => ({ ...s, pending: null, note: "failed" }));
      } else if (!alive()) return;
      close(({ CALL_LIMIT: "limit", RECORDING_CHANGED: "changed", RECORDING_REQUIRED: "changed" } as const)[asFailure(err).code] ?? "failed");
    });
  }, [api, close, giveFace, hangUp, look, play, watch]);

  const send = useCallback((written: string) => {
    const call = current.current;
    const text = written.trim().slice(0, MESSAGE_LENGTH);
    if (!text || call?.mode !== "chat" || !call.room?.remoteParticipants.size) return;
    const id = ++count.current;
    setState((s) => ({ ...s, messages: [...s.messages, { id, mine: true, text }] }));
    void call.room.localParticipant.sendText(text, { topic: "lk.chat" }).catch(() => undefined);
  }, []);
  const show = useCallback(() => { if (current.current?.room) giveFace(current.current); }, [giveFace]);
  const mute = useCallback(() => {
    const microphone = current.current?.microphone;
    if (!microphone || hushed.current) return;
    const muted = !microphone.isMuted;
    void (muted ? microphone.mute() : microphone.unmute()).then(() => setState((s) => ({ ...s, muted })));
  }, []);
  const hush = useCallback((quiet: boolean) => {
    if (hushed.current === quiet) return;
    hushed.current = quiet;
    setState((s) => ({ ...s, quiet }));
    const call = current.current;
    // Not by volume: phones by Apple do not let a page change that.
    call?.sounds.forEach((sound) => { sound.muted = quiet; });
    const microphone = call?.microphone;
    // Someone who had muted the microphone finds it as it was.
    if (quiet) wasMuted.current = microphone?.isMuted ?? false;
    if (!wasMuted.current) void (quiet ? microphone?.mute() : microphone?.unmute());
  }, []);
  const borrow = useCallback(() => {
    const track = current.current?.microphone?.mediaStreamTrack.clone() ?? null;
    if (track) track.enabled = true;
    return track;
  }, []);
  const unsilence = useCallback(() => { for (const room of [current.current?.room, current.current?.face?.room]) void room?.startAudio(); }, []);
  const end = useCallback(() => {
    next.current = null;
    close("ended");
    hangUp();
  }, [close, hangUp]);

  return { ...state, start, send, show, mute, unsilence, hush, borrow, end };
}
