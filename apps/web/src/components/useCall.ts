"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import type { LocalAudioTrack, RemoteTrack, Room, RoomEvent } from "livekit-client";
import { asFailure, useApi } from "@kyc/ui/api";
import type { VideoOffer } from "@/types";

/** The officer is started when the room is made. If it has not come by then, it will not. */
const OFFICER_JOINS_WITHIN = 15_000;
/** The recorder starts with the call, or again after a failure. After this the user is told that there is none. */
const RECORDER_JOINS_WITHIN = 10_000;

/** Why there is no call now. Each has a text, `call.<reason>`. */
export type CallNote = "ended" | "failed" | "blocked" | "limit" | "changed";
/** Why the officer has no face now, although it could have one. Each has a text, `video.<reason>`. */
export type VideoNote = "gone" | "network" | "limit";
export interface Call {
  phase: "off" | "connecting" | "live";
  note: CallNote | null;
  /** What the officer is doing, from its own room attribute. */
  officer: "listening" | "thinking" | "speaking";
  caption: string;
  muted: boolean;
  /** The browser wants a press before it plays sound. */
  silent: boolean;
  /** `good` until the media server says otherwise. */
  connection: "good" | "weak" | "lost";
  video: "off" | "starting" | "on";
  /** The officer's moving picture, once it may be shown. */
  picture: RemoteTrack | null;
  videoNote: VideoNote | null;
  /** `on` only while a recorder is really in one of the rooms: the media server says so, not our own plan. */
  recording: "none" | "waiting" | "on" | "missing";
  /** `agreed`: the terms of the recording that the user has agreed to, or null. */
  start: (language: string, offer: VideoOffer | null, agreed: string | null) => void;
  /** Gives the officer a face, or takes it away. The call goes on either way. */
  show: () => void;
  hide: () => void;
  mute: () => void;
  unsilence: () => void;
  end: () => void;
  /** While the user is filmed, the officer hears nothing and is not heard: its voice must not be in that film. */
  hush: (quiet: boolean) => void;
  /** A second line from the open microphone, or null. Some phones give a page only one microphone. */
  borrow: () => MediaStreamTrack | null;
}
type State = Omit<Call, "start" | "show" | "hide" | "mute" | "unsilence" | "end" | "hush" | "borrow">;
/** The face has a room of its own, because its maker must not hear the user. */
interface Face {
  room?: Room;
  picture?: RemoteTrack;
}
interface Running {
  room?: Room;
  microphone?: LocalAudioTrack;
  offer: VideoOffer | null;
  face?: Face;
  /** Of the call's room and of the face's. */
  quality: Map<Room, State["connection"]>;
  weak?: ReturnType<typeof setTimeout>;
  agreed: string | null;
  unrecorded?: ReturnType<typeof setTimeout>;
  /** What the officer's voice comes out of. */
  sounds: Set<HTMLMediaElement>;
}
const QUIET: State = { phase: "off", note: null, officer: "listening", caption: "", muted: false, silent: false, connection: "good", video: "off", picture: null, videoNote: null, recording: "none" };
const NO_FACE = { video: "off", picture: null } as const;

/**
 * One call beside the steps, by voice or with the officer's face. It never touches them: when it fails or ends, the screen stays as it is.
 * It is held by the page and not by a step, so it goes on while the steps change.
 */
export function useCall(): Call {
  const api = useApi();
  const [state, setState] = useState<State>(QUIET);
  // The call that counts. Everything an older one still reports is ignored.
  const current = useRef<Running | null>(null);
  const hushed = useRef(false);
  const wasMuted = useRef(false);
  const play = useCallback((call: Running, track: RemoteTrack) => {
    const sound = track.attach();
    sound.muted = hushed.current;
    call.sounds.add(sound);
    document.body.append(sound);
  }, []);

  const close = useCallback((note: CallNote | null) => {
    const call = current.current;
    current.current = null;
    clearTimeout(call?.weak);
    clearTimeout(call?.unrecorded);
    call?.microphone?.stop();
    void call?.room?.disconnect();
    void call?.face?.room?.disconnect();
    setState({ ...QUIET, note });
  }, []);
  useEffect(() => () => close(null), [close]);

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
  const takeAway = useCallback((call: Running, reason: "USER" | "NETWORK") => {
    if (!call.face) return;
    drop(call, reason === "NETWORK" ? "network" : null);
    void api.post("/me/call/video", { on: false, reason }).catch(() => undefined);
  }, [api, drop]);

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
      } else call.weak ??= setTimeout(() => { call.weak = undefined; takeAway(call, "NETWORK"); }, (call.offer?.weak_network_seconds ?? 0) * 1000);
    };
    room
      .on(events.ConnectionQualityChanged, (quality, who) => { if (who.isLocal) rate(quality === "poor" ? "weak" : quality === "lost" ? "lost" : "good"); })
      .on(events.Reconnecting, () => rate("lost"))
      .on(events.Reconnected, () => rate("good"))
      .on(events.RecordingStatusChanged, () => look(call))
      .on(events.AudioPlaybackStatusChanged, () => {
        if (current.current === call) setState((s) => ({ ...s, silent: [call.room, call.face?.room].some((r) => r && !r.canPlaybackAudio) }));
      });
  }, [look, takeAway]);

  const giveFace = useCallback((call: Running) => {
    if (call.face || !call.offer) return;
    const face: Face = {};
    call.face = face;
    const wanted = (): boolean => current.current === call && call.face === face;
    setState((s) => ({ ...s, video: "starting", picture: null, videoNote: null }));
    void (async () => {
      const { Room, RoomEvent, Track } = await import("livekit-client");
      if (!wanted()) return;
      const ticket = await api.post<{ url: string; token: string }>("/me/call/video", { on: true });
      // Taken away meanwhile. The server may have heard that first, so it hears it again.
      if (!wanted()) return void (current.current === call && !call.face && api.post("/me/call/video", { on: false, reason: call.offer?.optional ? "USER" : "NETWORK" }).catch(() => undefined));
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

  const start = useCallback((language: string, offer: VideoOffer | null, agreed: string | null) => {
    if (current.current || hushed.current) return;
    const call: Running = { offer, agreed, quality: new Map(), sounds: new Set() };
    current.current = call;
    const alive = (): boolean => current.current === call;
    const change = (part: Partial<State>): void => { if (alive()) setState((s) => ({ ...s, ...part })); };
    setState({ ...QUIET, phase: "connecting" });

    void (async () => {
      const { createLocalAudioTrack, Room, RoomEvent, Track } = await import("livekit-client");
      // The microphone first: a refusal must not use up one of the day's calls.
      let microphone: LocalAudioTrack;
      try {
        microphone = await createLocalAudioTrack({ echoCancellation: true, noiseSuppression: true, autoGainControl: true });
      } catch {
        if (alive()) close("blocked");
        return;
      }
      if (!alive()) return microphone.stop();
      call.microphone = microphone;

      const ticket = await api.post<{ url: string; token: string }>("/me/call", { consent: true, language, recording: agreed });
      if (!alive()) return void api.post("/me/call/end").catch(() => undefined);
      const room = new Room();
      call.room = room;
      const late = setTimeout(() => {
        if (!alive() || room.remoteParticipants.size) return;
        close("failed");
        void api.post("/me/call/end").catch(() => undefined);
      }, OFFICER_JOINS_WITHIN);

      watch(call, room, RoomEvent);
      room
        .on(RoomEvent.TrackSubscribed, (track) => { if (track.kind === Track.Kind.Audio) play(call, track); })
        .on(RoomEvent.TrackUnsubscribed, (track) => { for (const element of track.detach()) element.remove(); })
        .on(RoomEvent.ParticipantConnected, () => change({ phase: "live" }))
        .on(RoomEvent.ParticipantAttributesChanged, (changed) => {
          const now = changed["lk.agent.state"];
          if (now !== "listening" && now !== "thinking" && now !== "speaking") return;
          change({ officer: now });
          // `thinking` too comes before a sentence that may still be said in the call.
          if (now === "listening" && call.face?.picture) change({ video: "on", picture: call.face.picture });
        })
        // The officer left, or the room was closed. Which of the two makes no difference to the user.
        .on(RoomEvent.ParticipantDisconnected, () => { if (alive()) close("ended"); })
        .on(RoomEvent.Disconnected, () => {
          clearTimeout(late);
          if (alive()) close("ended");
        });
      room.registerTextStreamHandler("lk.transcription", (reader, from) => {
        if (from.identity === room.localParticipant.identity) return;
        void (async () => {
          let text = "";
          for await (const piece of reader) change({ caption: (text += piece) });
        })().catch(() => undefined);
      });
      await room.connect(ticket.url, ticket.token);
      await room.localParticipant.publishTrack(microphone);
      if (room.remoteParticipants.size) change({ phase: "live" });
      look(call);
      if (alive() && offer?.from_start) giveFace(call);
    })().catch((err: unknown) => {
      if (alive()) close(({ CALL_LIMIT: "limit", RECORDING_CHANGED: "changed", RECORDING_REQUIRED: "changed" } as const)[asFailure(err).code] ?? "failed");
    });
  }, [api, close, giveFace, look, play, watch]);

  const show = useCallback(() => { if (current.current?.room) giveFace(current.current); }, [giveFace]);
  const hide = useCallback(() => { if (current.current) takeAway(current.current, "USER"); }, [takeAway]);
  const mute = useCallback(() => {
    const microphone = current.current?.microphone;
    if (!microphone || hushed.current) return;
    const muted = !microphone.isMuted;
    void (muted ? microphone.mute() : microphone.unmute()).then(() => setState((s) => ({ ...s, muted })));
  }, []);
  const hush = useCallback((quiet: boolean) => {
    if (hushed.current === quiet) return;
    hushed.current = quiet;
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
    close("ended");
    void api.post("/me/call/end").catch(() => undefined);
  }, [api, close]);

  return { ...state, start, show, hide, mute, unsilence, hush, borrow, end };
}
