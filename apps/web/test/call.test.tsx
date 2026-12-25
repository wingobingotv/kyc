// @vitest-environment happy-dom
import { act, useLayoutEffect, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { CallBar } from "../src/components/CallBar";
import { useCall, type Call } from "../src/components/useCall";
import { Providers } from "../src/components/Providers";
import type { RecordingOffer, VideoOffer } from "../src/types";

type Listener = (...args: unknown[]) => void;
/** Stands for LiveKit's room. The test decides when the officer comes and goes. */
class FakeRoom {
  static last: FakeRoom | null = null;
  static all: FakeRoom[] = [];
  readonly remoteParticipants = new Map<string, unknown>();
  readonly localParticipant = { identity: "user", publishTrack: vi.fn(async () => undefined) };
  readonly disconnect = vi.fn(async () => undefined);
  readonly connect = vi.fn(async () => undefined);
  readonly startAudio = vi.fn(async () => undefined);
  canPlaybackAudio = true;
  isRecording = false;
  recorder(present: boolean): void { this.isRecording = present; this.emit("recordingStatusChanged", present); }
  text: ((reader: AsyncIterable<string>, from: { identity: string }) => void) | null = null;
  private readonly listeners = new Map<string, Listener[]>();
  constructor() { FakeRoom.last = this; FakeRoom.all.push(this); }
  on(event: string, listener: Listener): this { this.listeners.set(event, [...(this.listeners.get(event) ?? []), listener]); return this; }
  emit(event: string, ...args: unknown[]): void { for (const listener of this.listeners.get(event) ?? []) listener(...args); }
  registerTextStreamHandler(_: string, handler: NonNullable<FakeRoom["text"]>): void { this.text = handler; }
  join(): void { this.remoteParticipants.set("officer", {}); this.emit("participantConnected"); }
}
const microphone = { isMuted: false, stop: vi.fn(), mute: vi.fn(async () => { microphone.isMuted = true; }), unmute: vi.fn(async () => { microphone.isMuted = false; }) };
const openMicrophone = vi.fn(async () => microphone);
vi.mock("livekit-client", () => ({
  Room: FakeRoom, createLocalAudioTrack: () => openMicrophone(), Track: { Kind: { Audio: "audio" } },
  RoomEvent: { TrackSubscribed: "trackSubscribed", TrackUnsubscribed: "trackUnsubscribed", ParticipantConnected: "participantConnected", ParticipantDisconnected: "participantDisconnected", ParticipantAttributesChanged: "participantAttributesChanged", AudioPlaybackStatusChanged: "audioPlaybackChanged", Disconnected: "disconnected", ActiveSpeakersChanged: "activeSpeakersChanged", ConnectionQualityChanged: "connectionQualityChanged", Reconnecting: "reconnecting", Reconnected: "reconnected", RecordingStatusChanged: "recordingStatusChanged" },
}));

let call: Call;
let root: Root;
let page: HTMLElement;
let camera = false;
let offer: VideoOffer | null = null;
let recording: RecordingOffer | null = null;
const asked: string[] = [];
let answer: () => Response;
function Page(): ReactNode {
  const now = useCall();
  useLayoutEffect(() => { call = now; });
  return <CallBar call={now} offered video={offer} recording={recording} camera={camera} />;
}
const draw = (): Promise<void> => act(async () => root.render(<Providers origin="https://api.test" language="en" chosen theme=""><Page /></Providers>));
const settle = (ms = 0): Promise<void> => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const begin = async (agreed: string | null = null): Promise<void> => {
  act(() => call.start("fa-IR", offer, agreed));
  await vi.dynamicImportSettled();
  await settle();
};

beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.useFakeTimers();
  vi.clearAllMocks();
  microphone.isMuted = false;
  FakeRoom.last = null;
  FakeRoom.all = [];
  offer = recording = null;
  camera = false;
  asked.length = 0;
  answer = () => Response.json({ url: "wss://rtc.test", token: "t" }, { status: 201 });
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
    asked.push(`${url.slice("https://api.test/v1".length)} ${String(init.body)}`);
    return url.endsWith("/end") || String(init.body).includes('"on":false') ? new Response(null, { status: 204 }) : answer();
  }));
  page = document.createElement("div");
  root = createRoot(page);
  await draw();
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("connects, follows the officer and hangs up", async () => {
  await begin();
  expect(asked).toEqual(['/me/call {"consent":true,"language":"fa-IR","recording":null}']);
  expect(call.phase).toBe("connecting");
  const room = FakeRoom.last!;
  expect(room.connect).toHaveBeenCalledWith("wss://rtc.test", "t");
  act(() => room.join());
  expect(call.phase).toBe("live");
  act(() => room.emit("participantAttributesChanged", { "lk.agent.state": "speaking" }));
  room.text!((async function* () { yield "سلام، "; yield "وقتتون بخیر."; })(), { identity: "officer" });
  await settle();
  expect(call).toMatchObject({ officer: "speaking", caption: "سلام، وقتتون بخیر." });
  await act(async () => call.mute());
  expect(call.muted).toBe(true);
  await act(async () => call.end());
  expect(call).toMatchObject({ phase: "off", note: "ended" });
  expect(asked.at(-1)).toBe("/me/call/end {}");
  expect(microphone.stop).toHaveBeenCalled();
  expect(room.disconnect).toHaveBeenCalled();
});
it("gives up when no officer comes", async () => {
  await begin();
  await settle(15_000);
  expect(call).toMatchObject({ phase: "off", note: "failed" });
  expect(asked.at(-1)).toBe("/me/call/end {}");
  expect(microphone.stop).toHaveBeenCalled();
});
it("does not use up a call when the microphone is refused", async () => {
  openMicrophone.mockRejectedValueOnce(new DOMException("no", "NotAllowedError"));
  await begin();
  expect(call).toMatchObject({ phase: "off", note: "blocked" });
  expect(asked).toEqual([]);
});
it.each([[409, "CALL_LIMIT", "limit"], [409, "CALL_UNAVAILABLE", "failed"], [503, "CALL_UNAVAILABLE", "failed"], [409, "RECORDING_CHANGED", "changed"]])("says why there is no call: %i %s", async (status, code, note) => {
  answer = () => Response.json({ error: { code, details: [] } }, { status });
  await begin();
  expect(call).toMatchObject({ phase: "off", note });
  expect(microphone.stop).toHaveBeenCalled();
});
it("goes back to the page when the officer leaves or the connection is lost", async () => {
  for (const event of ["participantDisconnected", "disconnected"]) {
    await begin();
    act(() => FakeRoom.last!.join());
    act(() => FakeRoom.last!.emit(event));
    expect(call).toMatchObject({ phase: "off", note: "ended" });
  }
});
it("stops cleanly when the user hangs up while it is still connecting", async () => {
  let open = (_: Response): void => undefined;
  vi.stubGlobal("fetch", vi.fn((url: string) => {
    asked.push(url);
    return url.endsWith("/end") ? Promise.resolve(new Response(null, { status: 204 })) : new Promise<Response>((resolve) => { open = resolve; });
  }));
  await begin();
  await act(async () => call.end());
  open(answer());
  await settle();
  expect(FakeRoom.last).toBeNull();
  expect(call).toMatchObject({ phase: "off", note: "ended" });
  // Once for the press, and once more because the server made the call only after it.
  expect(asked.filter((url) => url.endsWith("/end"))).toHaveLength(2);
});

// ---- The officer's face

const track = (kind: "audio" | "video") => ({ kind, attach: vi.fn((element?: HTMLElement) => element ?? document.createElement(kind)), detach: vi.fn(() => []) });
const OFFER: VideoOffer = { from_start: true, optional: true, weak_network_seconds: 8 };
const saying = (state: string): void => act(() => FakeRoom.all[0]!.emit("participantAttributesChanged", { "lk.agent.state": state }));
/** A running call whose officer is seen. */
const face = async (): Promise<{ room: FakeRoom; picture: ReturnType<typeof track> }> => {
  await begin();
  act(() => FakeRoom.all[0]!.join());
  await settle();
  const room = FakeRoom.all.at(-1)!;
  const picture = track("video");
  act(() => room.emit("trackSubscribed", picture, {}, { identity: "face" }));
  return { room, picture };
};
const buttons = (): string[] => [...page.querySelectorAll("button")].map((b) => b.textContent!);

it("does not claim to listen while a call that begins with a face waits for it", async () => {
  offer = { ...OFFER, from_start: true };
  await begin();
  const [voice, room] = FakeRoom.all as [FakeRoom, FakeRoom];
  act(() => voice.join());
  expect(page.textContent).toContain("Connecting…");
  expect(page.textContent).not.toContain("The assistant is listening");
  act(() => room.emit("trackSubscribed", track("video"), {}, { identity: "face" }));
  expect(call.video).toBe("on");
  expect(page.textContent).toContain("The assistant is listening");
});
it("shows the face from its own room, at the officer's first pause", async () => {
  offer = OFFER;
  await begin();
  const [voice, room] = FakeRoom.all as [FakeRoom, FakeRoom];
  expect(asked).toEqual(['/me/call {"consent":true,"language":"fa-IR","recording":null}', '/me/call/video {"on":true}']);
  act(() => voice.join());
  saying("speaking");
  const picture = track("video");
  act(() => room.emit("trackSubscribed", track("video"), {}, { identity: "someone" }));
  act(() => room.emit("trackSubscribed", picture, {}, { identity: "face" }));
  expect(call.video).toBe("starting");
  expect(page.querySelector("video")).toBeNull();
  // Another sentence follows, and it may still be said in the call.
  saying("thinking");
  expect(call.video).toBe("starting");
  saying("listening");
  expect(call.video).toBe("on");
  expect(picture.attach).toHaveBeenCalledWith(page.querySelector("video"));
  // Nothing of the user's goes into the face's room.
  expect(room.localParticipant.publishTrack).not.toHaveBeenCalled();
  expect(voice.localParticipant.publishTrack).toHaveBeenCalledTimes(1);
});
it("makes room for the user's own camera", async () => {
  offer = OFFER;
  await face();
  const large = page.querySelector("video")!.className;
  camera = true;
  await draw();
  expect(page.querySelector("video")!.className).not.toBe(large);
});
it("changes between voice and video within the same call", async () => {
  offer = { ...OFFER, from_start: false };
  await begin();
  act(() => FakeRoom.last!.join());
  expect(FakeRoom.all).toHaveLength(1);
  act(() => call.show());
  await settle();
  const room = FakeRoom.all[1]!;
  act(() => room.emit("trackSubscribed", track("video"), {}, { identity: "face" }));
  expect(call.video).toBe("on");
  act(() => call.hide());
  await settle();
  expect(call).toMatchObject({ phase: "live", video: "off", picture: null, videoNote: null });
  expect(asked.at(-1)).toBe('/me/call/video {"on":false,"reason":"USER"}');
  expect(room.disconnect).toHaveBeenCalled();
  expect(FakeRoom.all[0]!.disconnect).not.toHaveBeenCalled();
  expect(page.querySelector("video")).toBeNull();
});
it("goes on by voice when the face is gone, and says so", async () => {
  offer = OFFER;
  const { room } = await face();
  act(() => room.emit("disconnected"));
  expect(call).toMatchObject({ phase: "live", video: "off", picture: null, videoNote: "gone" });
  expect(page.querySelector("video")).toBeNull();
});
it("gives up the picture on a weak connection, but not for a short moment", async () => {
  offer = OFFER;
  const { room } = await face();
  const quality = (value: string): void => act(() => room.emit("connectionQualityChanged", value, { isLocal: true }));
  quality("poor");
  expect(call.connection).toBe("weak");
  await settle(7_000);
  quality("good");
  await settle(5_000);
  expect(call).toMatchObject({ video: "on", connection: "good" });
  quality("lost");
  await settle(8_000);
  expect(call).toMatchObject({ phase: "live", video: "off", videoNote: "network" });
  expect(asked.at(-1)).toBe('/me/call/video {"on":false,"reason":"NETWORK"}');
});
it("offers only what is possible", async () => {
  offer = { ...OFFER, optional: false };
  const { room } = await face();
  const fixed = buttons().length;
  act(() => room.emit("disconnected"));
  expect(buttons()).toHaveLength(fixed + 1); // It can be shown again.
  answer = () => Response.json({ error: { code: "VIDEO_LIMIT", details: [] } }, { status: 409 });
  act(() => call.show());
  await settle();
  expect(call.videoNote).toBe("limit");
  expect(buttons()).toHaveLength(fixed);
});
it("leaves no face behind when the user hangs up", async () => {
  offer = OFFER;
  const { room } = await face();
  await act(async () => call.end());
  expect(room.disconnect).toHaveBeenCalled();
  expect(call).toMatchObject({ phase: "off", video: "off", picture: null });
});

// ---- Recording

const RECORDING: RecordingOffer = { terms: "audio+text;90d", video: false, required: false, transcript: true, days: 90 };
const press = (text: string): Promise<void> => act(async () => { [...page.querySelectorAll("button")].find((b) => b.textContent === text)!.click(); });
const ask = async (offered: RecordingOffer | null): Promise<string> => {
  recording = offered;
  await draw();
  await press("Talk to the AI assistant");
  return page.querySelector("dialog")!.textContent!;
};

it("says what is recorded and for how long, and takes a yes or a no", async () => {
  expect(await ask(RECORDING)).toMatch(/would like to record.*Your voice and the assistant’s voice.*written down.*90/s);
  expect(page.textContent).not.toContain("We do not record");
  await press("Start without a recording");
  await vi.dynamicImportSettled();
  await settle();
  expect(asked).toEqual(['/me/call {"consent":true,"language":"en","recording":null}']);
  expect(call.recording).toBe("none");
  await act(async () => call.end());
  await ask(RECORDING);
  await press("I agree, record and start the call");
  await vi.dynamicImportSettled();
  await settle();
  expect(asked.at(-1)).toBe('/me/call {"consent":true,"language":"en","recording":"audio+text;90d"}');
});
it("offers no call without a recording where there is none, and says so where nothing is recorded", async () => {
  expect(await ask({ ...RECORDING, required: true })).toContain("only possible with a recording");
  expect(buttons()).not.toContain("Start without a recording");
  await press("Close");
  expect(await ask(null)).toContain("We do not record the call.");
  expect(buttons()).toContain("I agree, start the call");
});
it("shows the sign for recording only while a recorder is there", async () => {
  recording = RECORDING;
  await begin(RECORDING.terms);
  const room = FakeRoom.last!;
  act(() => room.join());
  expect(call.recording).toBe("waiting");
  expect(page.textContent).not.toContain("Recording");
  act(() => room.recorder(true));
  expect(call.recording).toBe("on");
  expect(page.textContent).toContain("Recording");
  // It stops: a new one has ten seconds, then the user is told.
  act(() => room.recorder(false));
  expect(call.recording).toBe("waiting");
  await settle(10_000);
  expect(call).toMatchObject({ phase: "live", recording: "missing" });
  act(() => room.recorder(true));
  expect(call.recording).toBe("on");
});
it("counts the recorder in the face's room, and never hides one", async () => {
  offer = OFFER;
  const { room } = await face();
  // Not agreed to, so this must not happen. If it does, the user sees it.
  act(() => room.recorder(true));
  expect(call.recording).toBe("on");
  act(() => room.emit("disconnected"));
  expect(call.recording).toBe("none");
});
it("is quiet both ways while the user is filmed, and leaves the microphone as it was", async () => {
  await begin();
  const room = FakeRoom.last!;
  act(() => room.join());
  const sound = document.createElement("audio");
  act(() => room.emit("trackSubscribed", { kind: "audio", attach: () => sound }));
  await act(async () => call.hush(true));
  expect([microphone.isMuted, sound.muted, call.muted]).toEqual([true, true, false]);
  // A press on the button cannot open it again, and a voice that arrives now is not heard either.
  await act(async () => call.mute());
  const late = document.createElement("audio");
  act(() => room.emit("trackSubscribed", { kind: "audio", attach: () => late }));
  expect([microphone.isMuted, late.muted]).toEqual([true, true]);
  await act(async () => call.hush(false));
  expect([microphone.isMuted, sound.muted, late.muted]).toEqual([false, false, false]);

  await act(async () => call.mute());
  await act(async () => call.hush(true));
  await act(async () => call.hush(false));
  expect(microphone.isMuted).toBe(true);
});
it("does not start a call while the user is filmed", async () => {
  await act(async () => call.hush(true));
  await begin();
  expect(asked).toEqual([]);
  await act(async () => call.hush(false));
  await begin();
  expect(call.phase).toBe("connecting");
});
