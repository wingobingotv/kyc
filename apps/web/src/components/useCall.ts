"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import type { LocalAudioTrack, Room } from "livekit-client";
import { asFailure, useApi } from "@kyc/ui/api";

/** The officer is started when the room is made. If it has not come by then, it will not. */
const OFFICER_JOINS_WITHIN = 15_000;

/** Why there is no call now. Each has a text, `call.<reason>`. */
export type CallNote = "ended" | "failed" | "blocked" | "limit";
export interface VoiceCall {
  phase: "off" | "connecting" | "live";
  note: CallNote | null;
  /** What the officer is doing, from its own room attribute. */
  officer: "listening" | "thinking" | "speaking";
  caption: string;
  muted: boolean;
  /** The browser wants a press before it plays sound. */
  silent: boolean;
  start: (language: string) => void;
  mute: () => void;
  unsilence: () => void;
  end: () => void;
}
interface Running {
  room?: Room;
  microphone?: LocalAudioTrack;
}
const QUIET = { phase: "off", note: null, officer: "listening", caption: "", muted: false, silent: false } as const;

/**
 * One voice call beside the steps. It never touches them: when it fails or ends, the screen stays as it is.
 * It is held by the page and not by a step, so it goes on while the steps change.
 */
export function useCall(): VoiceCall {
  const api = useApi();
  const [state, setState] = useState<Omit<VoiceCall, "start" | "mute" | "unsilence" | "end">>(QUIET);
  // The call that counts. Everything an older one still reports is ignored.
  const current = useRef<Running | null>(null);

  const close = useCallback((note: CallNote | null) => {
    const call = current.current;
    current.current = null;
    call?.microphone?.stop();
    void call?.room?.disconnect();
    setState({ ...QUIET, note });
  }, []);
  useEffect(() => () => close(null), [close]);

  const start = useCallback((language: string) => {
    if (current.current) return;
    const call: Running = {};
    current.current = call;
    const alive = (): boolean => current.current === call;
    const change = (part: Partial<typeof state>): void => { if (alive()) setState((s) => ({ ...s, ...part })); };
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

      const ticket = await api.post<{ url: string; token: string }>("/me/call", { consent: true, language });
      if (!alive()) return void api.post("/me/call/end").catch(() => undefined);
      const room = new Room();
      call.room = room;
      const late = setTimeout(() => {
        if (!alive() || room.remoteParticipants.size) return;
        close("failed");
        void api.post("/me/call/end").catch(() => undefined);
      }, OFFICER_JOINS_WITHIN);

      room
        .on(RoomEvent.TrackSubscribed, (track) => { if (track.kind === Track.Kind.Audio) document.body.append(track.attach()); })
        .on(RoomEvent.TrackUnsubscribed, (track) => { for (const element of track.detach()) element.remove(); })
        .on(RoomEvent.ParticipantConnected, () => change({ phase: "live" }))
        .on(RoomEvent.ParticipantAttributesChanged, (changed) => {
          const now = changed["lk.agent.state"];
          if (now === "listening" || now === "thinking" || now === "speaking") change({ officer: now });
        })
        .on(RoomEvent.AudioPlaybackStatusChanged, () => change({ silent: !room.canPlaybackAudio }))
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
    })().catch((err: unknown) => {
      if (alive()) close(asFailure(err).code === "CALL_LIMIT" ? "limit" : "failed");
    });
  }, [api, close]);

  const mute = useCallback(() => {
    const microphone = current.current?.microphone;
    if (!microphone) return;
    const muted = !microphone.isMuted;
    void (muted ? microphone.mute() : microphone.unmute()).then(() => setState((s) => ({ ...s, muted })));
  }, []);
  const unsilence = useCallback(() => void current.current?.room?.startAudio(), []);
  const end = useCallback(() => {
    close("ended");
    void api.post("/me/call/end").catch(() => undefined);
  }, [api, close]);

  return { ...state, start, mute, unsilence, end };
}
