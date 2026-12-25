// @vitest-environment happy-dom
import { act, useEffect, useLayoutEffect, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Assistant } from "../src/components/Assistant";
import { cameraIn, Journey } from "../src/components/Journey";
import { useCall, type Call } from "../src/components/useCall";
import { Providers } from "../src/components/Providers";
import { WelcomeStep } from "../src/components/WelcomeStep";
import type { CallOffer, CurrentStep, RecordingOffer, SessionMode, Verification } from "../src/types";

type Listener = (...args: unknown[]) => void;
/** Stands for LiveKit's room. The test decides when the officer comes and goes. */
class FakeRoom {
  static last: FakeRoom | null = null;
  static all: FakeRoom[] = [];
  readonly remoteParticipants = new Map<string, unknown>();
  readonly localParticipant = { identity: "user", publishTrack: vi.fn(async () => undefined), sendText: vi.fn(async () => ({})) };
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
  RoomEvent: { TrackSubscribed: "trackSubscribed", TrackUnsubscribed: "trackUnsubscribed", ParticipantConnected: "participantConnected", ParticipantDisconnected: "participantDisconnected", ParticipantAttributesChanged: "participantAttributesChanged", AudioPlaybackStatusChanged: "audioPlaybackChanged", Disconnected: "disconnected", ActiveSpeakersChanged: "activeSpeakersChanged", ConnectionQualityChanged: "connectionQualityChanged", Reconnecting: "reconnecting", Reconnected: "reconnected", RecordingStatusChanged: "recordingStatusChanged", DataReceived: "dataReceived" },
}));
/** The user's own camera: whether the page has it open, and how it would open it. */
const mirror: { on: boolean; open: (() => Promise<MediaStream>) | null } = { on: false, open: null };
vi.mock("../src/components/camera", async (original) => ({
  ...(await original<object>()),
  useCamera: (_: string, on: boolean, open: () => Promise<MediaStream>) => {
    Object.assign(mirror, { on, open });
    // As the real one does: the camera is given back when what showed it leaves the page.
    useEffect(() => () => { mirror.on = false; }, []);
    return { video: { current: null }, state: on ? "ready" : "starting" };
  },
}));

let call: Call;
let root: Root;
let page: HTMLElement;
let filming = false;
/** The step opens the camera without showing it: the check of the camera. */
let taken = false;
/** As wide as a computer, where the assistant stands beside the step. Otherwise a phone, where it can be made small. */
let wide = true;
const OFFER: CallOffer = { start: "voice", modes: [{ mode: "chat", recording: null }, { mode: "voice", recording: null }, { mode: "video", recording: null }], ready: true, agreed: false, knows: false, watches: false, weak_network_seconds: 8 };
let offer: CallOffer | null = OFFER;
/** The AI officer leads and has opened nothing: the assistant has the page to itself. */
let alone = false;
/** The AI officer has opened something below the assistant. */
let opened = false;
/** What the server knows of the verification. With it, the whole page is drawn and not the assistant alone. */
let verification: Verification | null = null;
/** How often the page has asked for it. */
let looked = 0;
const asked: string[] = [];
let answer: () => Response;
function Page(): ReactNode {
  const now = useCall();
  useLayoutEffect(() => { call = now; });
  return <Assistant call={now} offer={offer} caseId="case_1" filming={filming} taken={taken || filming} alone={alone} opened={opened} />;
}
const draw = (): Promise<void> => act(async () => root.render(<Providers origin="https://api.test" language="en" chosen theme="">{verification ? <Journey /> : <Page />}</Providers>));
const settle = async (ms = 0): Promise<void> => {
  await vi.dynamicImportSettled();
  await act(async () => { await vi.advanceTimersByTimeAsync(ms); });
};
const begin = async (mode: SessionMode = "voice", agreed: string | null = null): Promise<void> => {
  act(() => call.start(mode, { language: "fa-IR", agreed, weakSeconds: 8 }));
  await settle();
};
const started = (mode: SessionMode, language = "fa-IR", recording: string | null = null): string => `/me/call ${JSON.stringify({ consent: true, language, recording, mode })}`;
const buttons = (): string[] => [...page.querySelectorAll("button")].map((b) => b.getAttribute("aria-label") ?? b.textContent);
const press = async (name: string): Promise<void> => {
  const found = [...page.querySelectorAll("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent) === name);
  if (!found) throw new Error(`No button "${name}" among: ${buttons().join(" | ")}`);
  await act(async () => found.click());
  await settle();
};
/** Where the assistant was not agreed to with the privacy notice, what it does is read and agreed to before its first session. */
const first = async (kind: "Chat" | "Voice call" | "Video call"): Promise<void> => {
  await press(kind);
  await press(`I agree, start the ${kind.toLowerCase()}`);
};

beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.useFakeTimers();
  vi.clearAllMocks();
  sessionStorage.clear();
  microphone.isMuted = false;
  FakeRoom.last = null;
  FakeRoom.all = [];
  offer = OFFER;
  filming = false;
  taken = false;
  alone = false;
  opened = false;
  verification = null;
  looked = 0;
  wide = true;
  vi.stubGlobal("matchMedia", () => ({ get matches() { return wide; }, addEventListener: () => undefined, removeEventListener: () => undefined }));
  Object.assign(mirror, { on: false, open: null });
  asked.length = 0;
  answer = () => Response.json({ url: "wss://rtc.test", token: "t" }, { status: 201 });
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
    if (url.endsWith("/me/verification")) {
      looked += 1;
      return Response.json(verification);
    }
    asked.push(`${url.slice("https://api.test/v1".length)} ${String(init.body)}`);
    return url.endsWith("/end") || url.endsWith("/consents") || String(init.body).includes('"on":false') ? new Response(null, { status: 204 }) : answer();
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

// ---- A voice call

it("connects, follows the officer and hangs up", async () => {
  await begin();
  expect(asked).toEqual([started("voice")]);
  expect(call).toMatchObject({ phase: "connecting", mode: "voice", since: null });
  const room = FakeRoom.last!;
  expect(room.connect).toHaveBeenCalledWith("wss://rtc.test", "t");
  act(() => room.join());
  expect(call).toMatchObject({ phase: "live", since: Date.now() });
  act(() => room.emit("participantAttributesChanged", { "lk.agent.state": "speaking" }));
  room.text!((async function* () { yield "سلام، "; yield "وقتتون بخیر."; })(), { identity: "officer" });
  await settle();
  expect(call).toMatchObject({ officer: "speaking", caption: "سلام، وقتتون بخیر.", messages: [] });
  await act(async () => call.mute());
  expect(call.muted).toBe(true);
  await act(async () => call.end());
  expect(call).toMatchObject({ phase: "off", mode: null, note: "ended" });
  expect(asked.at(-1)).toBe("/me/call/end {}");
  expect(microphone.stop).toHaveBeenCalled();
  expect(room.disconnect).toHaveBeenCalled();
});
it("is a call screen: what the assistant does, how long it has lasted, the microphone and the end", async () => {
  await begin();
  act(() => FakeRoom.last!.join());
  expect(page.textContent).toContain("The assistant is listening");
  await settle(65_000);
  expect(page.querySelector("[role=timer]")!.textContent).toBe("01:05");
  expect(buttons()).toEqual(["Chat", "Voice call", "Video call", "Mute microphone", "End call"]);
  expect(page.querySelector("input")).toBeNull();
  expect(page.querySelector("video")).toBeNull();
  await press("Mute microphone");
  expect(buttons()).toContain("Unmute microphone");
  await press("End call");
  expect(call.phase).toBe("off");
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

// ---- What starts, and when

it("starts by itself what the platform asked for, once the user has agreed to it", async () => {
  expect(asked).toEqual([]);
  // Not agreed yet: it waits, and what it does with the user's words is there to read.
  expect(page.textContent).toMatch(/not a person.*Do not say or write numbers.*outside language service.*We do not record.*optional/s);
  expect(buttons()).toEqual(["Chat", "Voice call", "Video call"]);
  offer = { ...OFFER, start: "video", agreed: true };
  await draw();
  await settle();
  expect(asked).toEqual([started("video", "en"), '/me/call/video {"on":true}']);
  expect(call).toMatchObject({ phase: "connecting", mode: "video" });
});
it("asks for the agreement before a first session, where it was not given with the privacy notice", async () => {
  await press("Video call");
  expect(asked).toEqual([]);
  expect(page.querySelector("dialog")!.textContent).toMatch(/not a person.*Do not say or write numbers.*In a video call.*optional/s);
  await press("Close");
  expect([asked, page.querySelector("dialog")]).toEqual([[], null]);
  await first("Video call");
  expect(asked).toEqual([started("video", "en"), '/me/call/video {"on":true}']);
  expect(page.querySelector("dialog")).toBeNull();
});
it("does not come back by itself after the user has sent it away", async () => {
  offer = { ...OFFER, agreed: true };
  await draw();
  await settle();
  act(() => FakeRoom.last!.join());
  await press("End call");
  expect(asked).toEqual([started("voice", "en"), "/me/call/end {}"]);
  // The page is loaded again in the same tab.
  await act(async () => root.unmount());
  root = createRoot(page);
  await draw();
  await settle();
  expect(asked).toHaveLength(2);
  // It is one press away, and that press brings it back for later visits too.
  await press("Chat");
  expect(asked.at(-1)).toBe(started("chat", "en"));
  expect(sessionStorage.length).toBe(0);
});
it("waits for the privacy notice, and offers nothing where there is no assistant", async () => {
  offer = { ...OFFER, ready: false, agreed: true };
  await draw();
  await settle();
  expect([asked, page.textContent]).toEqual([[], ""]);
  offer = null;
  await draw();
  expect(page.textContent).toBe("");
});
it("starts each kind with one press, as a session of its own", async () => {
  await first("Voice call");
  act(() => FakeRoom.last!.join());
  const voice = FakeRoom.last!;
  await press("Chat");
  // The server is told of the new session and ends the old one itself: it knows then that the user only changed.
  expect(asked).toEqual([started("voice", "en"), started("chat", "en")]);
  expect(voice.disconnect).toHaveBeenCalled();
  expect(microphone.stop).toHaveBeenCalledTimes(1);
  expect(FakeRoom.all).toHaveLength(2);
  expect(call).toMatchObject({ phase: "connecting", mode: "chat", pending: null, caption: "", since: null });
  // What the old room still reports means nothing now.
  act(() => voice.emit("disconnected"));
  expect(call.phase).toBe("connecting");
  act(() => FakeRoom.last!.join());
  await press("Video call");
  expect(asked.slice(2)).toEqual([started("video", "en"), '/me/call/video {"on":true}']);
  expect(call.mode).toBe("video");
  expect(openMicrophone).toHaveBeenCalledTimes(2);
  // Pressing what is already open does nothing.
  await press("Video call");
  expect(asked).toHaveLength(4);
});
it("keeps the old session until the server has made the new one", async () => {
  await first("Voice call");
  const voice = FakeRoom.last!;
  act(() => voice.join());
  let open = (_: Response): void => undefined;
  vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>((resolve) => { open = resolve; })));
  await press("Chat");
  expect(call).toMatchObject({ phase: "connecting", mode: "chat" });
  expect(voice.disconnect).not.toHaveBeenCalled();
  open(answer());
  await settle();
  expect(voice.disconnect).toHaveBeenCalled();
});
it("leaves a chat as it is when the microphone for a call is refused", async () => {
  await first("Chat");
  const chat = FakeRoom.last!;
  act(() => chat.join());
  openMicrophone.mockRejectedValueOnce(new DOMException("no", "NotAllowedError"));
  await press("Voice call");
  expect(call).toMatchObject({ phase: "live", mode: "chat", pending: null, note: "blocked" });
  expect(page.textContent).toContain("may not use the microphone");
  expect(chat.disconnect).not.toHaveBeenCalled();
  expect(asked).toEqual([started("chat", "en")]);
  // It can be asked for again.
  await press("Voice call");
  expect(call).toMatchObject({ phase: "connecting", mode: "voice", note: null });
});

// ---- A chat

const write = async (text: string): Promise<void> => {
  const input = page.querySelector("input")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, text);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  // The page of this test is not in a document, and only there does a press on the button send a form.
  expect(page.querySelector<HTMLButtonElement>("button[type=submit]")!.disabled).toBe(!text.trim());
  await act(async () => page.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
  await settle();
};
it("is written: no microphone, no sound, and each answer a message of its own", async () => {
  await first("Chat");
  const room = FakeRoom.last!;
  expect(asked).toEqual([started("chat", "en")]);
  expect(openMicrophone).not.toHaveBeenCalled();
  expect(page.querySelector("input")!.disabled).toBe(true);
  act(() => room.join());
  expect(room.localParticipant.publishTrack).not.toHaveBeenCalled();
  expect(buttons()).toEqual(["Chat", "Voice call", "Video call", "End chat", "Send"]);
  expect(page.querySelector("[role=timer]")).toBeNull();

  room.text!((async function* () { yield "Hello. "; yield "I am an AI assistant."; })(), { identity: "officer" });
  await settle();
  await write("   ");
  expect(room.localParticipant.sendText).not.toHaveBeenCalled();
  await write("  Which document do I need?  ");
  expect(room.localParticipant.sendText).toHaveBeenCalledWith("Which document do I need?", { topic: "lk.chat" });
  expect(page.querySelector("input")!.value).toBe("");
  act(() => room.emit("participantAttributesChanged", { "lk.agent.state": "thinking" }));
  expect(page.textContent).toContain("The assistant is writing…");
  expect(page.querySelectorAll("[role=log] li[aria-hidden]")).toHaveLength(1);
  // What the room sends back under the user's own name is not shown twice, and an answer without words is no message.
  room.text!((async function* () { yield "Which document do I need?"; })(), { identity: "user" });
  room.text!((async function* () { yield " "; })(), { identity: "officer" });
  room.text!((async function* () { yield "Your ID card"; yield " or your passport."; })(), { identity: "officer" });
  await settle();
  act(() => room.emit("participantAttributesChanged", { "lk.agent.state": "listening" }));
  expect(call.messages.map((m) => [m.mine, m.text])).toEqual([[false, "Hello. I am an AI assistant."], [true, "Which document do I need?"], [false, "Your ID card or your passport."]]);
  expect([...page.querySelectorAll("[role=log] li")].map((li) => li.textContent)).toEqual(["Hello. I am an AI assistant.", "Which document do I need?", "Your ID card or your passport."]);
  expect(call.caption).toBe("");

  await press("End chat");
  expect(call).toMatchObject({ phase: "off", note: "ended", messages: [] });
  expect(asked.at(-1)).toBe("/me/call/end {}");
});
it("sends nothing empty, nothing endless, and nothing before the assistant is there", async () => {
  await begin("chat");
  const room = FakeRoom.last!;
  act(() => call.send("too early"));
  act(() => room.join());
  act(() => call.send("   "));
  expect(room.localParticipant.sendText).not.toHaveBeenCalled();
  act(() => call.send("x".repeat(2000)));
  expect(room.localParticipant.sendText).toHaveBeenCalledWith("x".repeat(500), { topic: "lk.chat" });
  expect(page.querySelector("input")!.maxLength).toBe(500);
});
it("can begin while the user is filmed, because it makes no sound", async () => {
  await act(async () => call.hush(true));
  expect([...page.querySelectorAll("button")].map((b) => b.disabled)).toEqual([false, true, true]);
  await begin("chat");
  expect(call).toMatchObject({ phase: "connecting", mode: "chat" });
});

// ---- A video call: the officer's face, and the user's own camera

const track = (kind: "audio" | "video") => ({ kind, attach: vi.fn((element?: HTMLElement) => element ?? document.createElement(kind)), detach: vi.fn(() => []) });
const saying = (state: string): void => act(() => FakeRoom.all[0]!.emit("participantAttributesChanged", { "lk.agent.state": state }));
/** A running video call whose officer is seen. */
const face = async (): Promise<{ room: FakeRoom; picture: ReturnType<typeof track> }> => {
  await begin("video");
  act(() => FakeRoom.all[0]!.join());
  await settle();
  const room = FakeRoom.all.at(-1)!;
  const picture = track("video");
  act(() => room.emit("trackSubscribed", picture, {}, { identity: "face" }));
  return { room, picture };
};
const pictures = (): HTMLVideoElement[] => [...page.querySelectorAll("video")];

it("does not claim to listen while it waits for its face", async () => {
  await begin("video");
  const [voice, room] = FakeRoom.all as [FakeRoom, FakeRoom];
  act(() => voice.join());
  expect(page.textContent).toContain("Connecting…");
  expect(page.textContent).toContain("The assistant’s picture is on its way…");
  expect(page.textContent).not.toContain("The assistant is listening");
  act(() => room.emit("trackSubscribed", track("video"), {}, { identity: "face" }));
  expect(call.video).toBe("on");
  expect(page.textContent).toContain("The assistant is listening");
});
it("shows the face from its own room, at the officer's first pause", async () => {
  await begin("video");
  const [voice, room] = FakeRoom.all as [FakeRoom, FakeRoom];
  expect(asked).toEqual([started("video"), '/me/call/video {"on":true}']);
  act(() => voice.join());
  saying("speaking");
  const picture = track("video");
  act(() => room.emit("trackSubscribed", track("video"), {}, { identity: "someone" }));
  act(() => room.emit("trackSubscribed", picture, {}, { identity: "face" }));
  expect(call.video).toBe("starting");
  // Another sentence follows, and it may still be said in the call.
  saying("thinking");
  expect(call.video).toBe("starting");
  saying("listening");
  expect(call.video).toBe("on");
  expect(picture.attach).toHaveBeenCalledWith(page.querySelector("video[aria-label='The AI assistant’s picture']"));
  // Nothing of the user's goes into the face's room.
  expect(room.localParticipant.publishTrack).not.toHaveBeenCalled();
  expect(voice.localParticipant.publishTrack).toHaveBeenCalledTimes(1);
});
it("shows the user their own camera, and sends it nowhere", async () => {
  const getUserMedia = vi.fn(async () => ({}) as MediaStream);
  vi.stubGlobal("navigator", { mediaDevices: { getUserMedia } });
  const { room } = await face();
  expect(pictures().map((v) => v.getAttribute("aria-label"))).toEqual(["The AI assistant’s picture", "Your camera"]);
  expect(buttons()).toEqual(["Chat", "Voice call", "Video call", "Mute microphone", "Hide my camera picture", "End call"]);
  expect(page.textContent).toContain("Only you see your own camera.");
  expect(mirror.on).toBe(true);
  // A small picture without sound, straight from the camera to the screen.
  await mirror.open!();
  expect(getUserMedia).toHaveBeenCalledWith({ audio: false, video: { facingMode: { ideal: "user" }, width: { ideal: 320 }, height: { ideal: 240 } } });
  // Only the microphone ever enters a room.
  expect(FakeRoom.all.flatMap((r) => r.localParticipant.publishTrack.mock.calls)).toEqual([[microphone]]);
  expect(room.localParticipant.publishTrack).not.toHaveBeenCalled();

  await press("Hide my camera picture");
  expect(mirror.on).toBe(false);
  expect(pictures()[1]!.className).toContain("hidden");
  await press("Show my camera picture");
  expect(mirror.on).toBe(true);
});
it("gives the camera to a step that films", async () => {
  await face();
  const large = pictures()[0]!.className;
  filming = true;
  await draw();
  expect(mirror.on).toBe(false);
  // Beside the step there is room for both: the assistant stays as it is, without the user's own picture.
  expect(pictures().map((v) => v.className)).toEqual([large]);
  expect(buttons()).toEqual(["Mute microphone", "End call"]);
});
it("leaves the camera to the check of the camera, and stays as large as it is", async () => {
  // With the small picture open, a browser gives the check the same small size, and no camera is sharp enough.
  taken = true;
  await face();
  expect(mirror.on).toBe(false);
  expect(pictures().map((v) => v.getAttribute("aria-label"))).toEqual(["The AI assistant’s picture"]);
  expect(buttons()).toEqual(["Chat", "Voice call", "Video call", "Mute microphone", "End call"]);
  expect(page.textContent).not.toContain("Only you see your own camera.");
  // On a phone too it keeps its size: this step shows no picture that needs the room.
  wide = false;
  await draw();
  expect(buttons()).toContain("Make the assistant smaller");
  taken = false;
  await draw();
  expect([mirror.on, pictures().length]).toEqual([true, 2]);
});
it("knows which steps open the camera and which of them show it", () => {
  const found = Object.fromEntries(["WELCOME", "DEVICE_CHECK", "DOCUMENT_SELECTION", "DOCUMENT_FRONT", "DOCUMENT_BACK", "DOCUMENT_ANALYSIS", "ACTIVE_LIVENESS", "PASSIVE_LIVENESS", "VIDEO_DECLARATION"].map((type) => [type, cameraIn(type)]));
  const [free, opened, shown] = [{ filming: false, taken: false }, { filming: false, taken: true }, { filming: true, taken: true }];
  expect(found).toEqual({
    WELCOME: free, DEVICE_CHECK: opened, DOCUMENT_SELECTION: free, DOCUMENT_FRONT: shown, DOCUMENT_BACK: shown,
    DOCUMENT_ANALYSIS: free, ACTIVE_LIVENESS: shown, PASSIVE_LIVENESS: shown, VIDEO_DECLARATION: shown,
  });
});

// ---- On a phone

it("can be made small on a phone, and stays in reach", async () => {
  wide = false;
  await begin();
  act(() => FakeRoom.last!.join());
  expect(buttons()).toEqual(["Make the assistant smaller", "Chat", "Voice call", "Video call", "Mute microphone", "End call"]);
  await press("Make the assistant smaller");
  // One line: what it does, for how long, the microphone and the end.
  expect(buttons()).toEqual(["Mute microphone", "End call", "Make the assistant larger"]);
  expect(page.textContent).toContain("Listening");
  expect(page.querySelector("[role=timer]")).not.toBeNull();
  await press("Mute microphone");
  expect(call.muted).toBe(true);
  await press("Make the assistant larger");
  expect(buttons()).toContain("Voice call");
  // Beside the step it has its own place, and nothing to make small.
  wide = true;
  await draw();
  expect(buttons()).toEqual(["Chat", "Voice call", "Video call", "Unmute microphone", "End call"]);
});
it("makes room on a phone for a step that films, and comes back after it", async () => {
  wide = false;
  await face();
  expect(pictures()).toHaveLength(2);
  filming = true;
  await draw();
  expect(mirror.on).toBe(false);
  expect(pictures().map((v) => v.getAttribute("aria-label"))).toEqual(["The AI assistant’s picture"]);
  expect(buttons()).toEqual(["Mute microphone", "End call", "Make the assistant larger"]);
  // Whoever wants to see it large during the step can, without their own picture: the step has the camera.
  await press("Make the assistant larger");
  expect([mirror.on, pictures().length, buttons().includes("Hide my camera picture")]).toEqual([false, 1, false]);
  filming = false;
  await draw();
  expect([mirror.on, pictures().length]).toEqual([true, 2]);
  // The next step that films gets its room again.
  filming = true;
  await draw();
  expect(buttons()).toEqual(["Mute microphone", "End call", "Make the assistant larger"]);
});
it("fills a phone when it has the page to itself, and makes room as soon as it has opened something", async () => {
  wide = false;
  alone = true;
  await draw();
  await begin();
  act(() => FakeRoom.last!.join());
  // Nothing to make room for: it cannot be made small, and the kinds of session have their names.
  expect(buttons()).toEqual(["Chat", "Voice call", "Video call", "Mute microphone", "End call"]);
  expect(page.querySelector(".stage")!.className).toContain("h-[calc(100dvh-8.5rem)]");
  alone = false;
  opened = true;
  await draw();
  expect(buttons()).toEqual(["Mute microphone", "End call", "Make the assistant larger"]);
  // Whoever wants it large while something is open can have it. What is opened next gets its room again.
  await press("Make the assistant larger");
  expect(buttons()).toContain("Make the assistant smaller");
  opened = false;
  alone = true;
  await draw();
  opened = true;
  alone = false;
  await draw();
  expect(buttons()).toEqual(["Mute microphone", "End call", "Make the assistant larger"]);
});
it("shows the newest answer of a chat in the small bar", async () => {
  wide = false;
  await begin("chat");
  const room = FakeRoom.last!;
  act(() => room.join());
  room.text!((async function* () { yield "Your ID card or your passport."; })(), { identity: "officer" });
  await settle();
  await press("Make the assistant smaller");
  expect(page.textContent).toContain("Your ID card or your passport.");
  expect(buttons()).toEqual(["End chat", "Make the assistant larger"]);
  expect(page.querySelector("input")).toBeNull();
  await press("Make the assistant larger");
  expect(page.querySelector("input")).not.toBeNull();
});
it("has a face only in a video call", async () => {
  await begin("voice");
  act(() => FakeRoom.last!.join());
  act(() => call.show());
  await settle();
  expect(FakeRoom.all).toHaveLength(1);
  expect(asked).toEqual([started("voice")]);
  expect(mirror.open).toBeNull();
});
it("goes on by voice when the face is gone, says so, and can show it again", async () => {
  const { room } = await face();
  act(() => room.emit("disconnected"));
  expect(call).toMatchObject({ phase: "live", mode: "video", video: "off", picture: null, videoNote: "gone" });
  expect(pictures().map((v) => v.getAttribute("aria-label"))).toEqual(["Your camera"]);
  expect(page.textContent).toContain("The call continues by voice.");
  await press("Show the assistant");
  expect(asked.at(-1)).toBe('/me/call/video {"on":true}');
  expect(call).toMatchObject({ video: "starting", videoNote: null });
});
it("gives up the picture on a weak connection, but not for a short moment", async () => {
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
it("offers the picture again only while there is time for it", async () => {
  const { room } = await face();
  act(() => room.emit("disconnected"));
  expect(buttons()).toContain("Show the assistant");
  answer = () => Response.json({ error: { code: "VIDEO_LIMIT", details: [] } }, { status: 409 });
  await press("Show the assistant");
  expect(call.videoNote).toBe("limit");
  expect(buttons()).not.toContain("Show the assistant");
});
it("leaves no face behind when the user hangs up or changes to a voice call", async () => {
  const { room } = await face();
  await press("Voice call");
  expect(room.disconnect).toHaveBeenCalled();
  expect(call).toMatchObject({ phase: "connecting", mode: "voice", video: "off", picture: null });
  expect(pictures()).toHaveLength(0);
  await act(async () => call.end());
  expect(call).toMatchObject({ phase: "off", video: "off", picture: null });
});

// ---- Recording

const RECORDING: RecordingOffer = { terms: "audio+text;90d", video: false, required: false, transcript: true, days: 90 };
const recorded = (recording: RecordingOffer | null): CallOffer => ({ ...OFFER, modes: [{ mode: "chat", recording: null }, { mode: "voice", recording }] });
const ask = async (recording: RecordingOffer | null): Promise<string> => {
  offer = recorded(recording);
  await draw();
  await first("Voice call");
  return page.querySelector("dialog")?.textContent ?? "";
};

it("says what is recorded and for how long, and takes a yes or a no", async () => {
  expect(await ask(RECORDING)).toMatch(/would like to record.*Your voice and the assistant’s voice.*written down.*90/s);
  expect(page.textContent).not.toContain("We do not record");
  expect(page.textContent).toContain("we ask you before it starts");
  expect(asked).toEqual([]);
  await press("Start without a recording");
  expect(asked).toEqual([started("voice", "en")]);
  expect(call.recording).toBe("none");
  await act(async () => call.end());
  await first("Voice call");
  await press("I agree, record and start the call");
  expect(asked.at(-1)).toBe(started("voice", "en", "audio+text;90d"));
});
it("offers no call without a recording where there is none, and never asks about one for a chat", async () => {
  expect(await ask({ ...RECORDING, required: true })).toContain("only possible with a recording");
  expect(buttons()).not.toContain("Start without a recording");
  await press("Close");
  await first("Chat");
  expect(page.querySelector("dialog")).toBeNull();
  expect(asked).toEqual([started("chat", "en")]);
});
it("asks about the recording by itself, instead of starting", async () => {
  offer = { ...recorded(RECORDING), agreed: true };
  await draw();
  await settle();
  expect(asked).toEqual([]);
  expect(page.querySelector("dialog")!.textContent).toContain("would like to record");
  await press("Close");
  await settle();
  expect(page.querySelector("dialog")).toBeNull();
});
it("shows the sign for recording only while a recorder is there", async () => {
  await begin("voice", RECORDING.terms);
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
  const { room } = await face();
  // Not agreed to, so this must not happen. If it does, the user sees it.
  act(() => room.recorder(true));
  expect(call.recording).toBe("on");
  expect(page.textContent).toContain("Recording");
  act(() => room.emit("disconnected"));
  expect(call.recording).toBe("none");
});

// ---- While the user is filmed

it("is quiet both ways while the user is filmed, and leaves the microphone as it was", async () => {
  await begin();
  const room = FakeRoom.last!;
  act(() => room.join());
  const sound = document.createElement("audio");
  act(() => room.emit("trackSubscribed", { kind: "audio", attach: () => sound }));
  await act(async () => call.hush(true));
  expect([microphone.isMuted, sound.muted, call.muted, call.quiet]).toEqual([true, true, false, true]);
  // A press on the button cannot open it again, and a voice that arrives now is not heard either.
  await act(async () => call.mute());
  const late = document.createElement("audio");
  act(() => room.emit("trackSubscribed", { kind: "audio", attach: () => late }));
  expect([microphone.isMuted, late.muted]).toEqual([true, true]);
  await act(async () => call.hush(false));
  expect([microphone.isMuted, sound.muted, late.muted, call.quiet]).toEqual([false, false, false, false]);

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

// ---- The privacy notice

const STEP: CurrentStep = { id: "stp_1", type: "WELCOME", problem: null, checking: false, opened: false, suggested: null, proposed: null, watched: false };
const welcome = async (view: Partial<Verification>): Promise<() => void> => {
  const next = vi.fn(async () => undefined);
  const whole = { platform: { name: "Example" }, account: "sara", due_at: null, retention_days: { face: 30, documents: 90 }, steps: [], call: null, ...view } as unknown as Verification;
  // From its first screen, whatever was shown before.
  await act(async () => root.render(null));
  await act(async () => root.render(<Providers origin="https://api.test" language="en" chosen theme=""><WelcomeStep view={whole} step={STEP} next={next} call={{ hush: vi.fn(), borrow: () => null }} led={false} /></Providers>));
  await press("Start");
  await act(async () => page.querySelector<HTMLInputElement>("input[name=privacy]")!.click());
  return next;
};
it("says with the privacy notice what the assistant does, and starts it on a yes", async () => {
  const next = await welcome({ call: { ...OFFER, start: "video", ready: false } });
  expect(page.textContent).toMatch(/AI assistant.*not a person.*It is not given the details of your document\. Do not say or write numbers.*It cannot see your camera or your photos\.In a chat.*In a voice call.*In a video call.*your own camera picture stays on your device.*optional/s);
  expect(page.textContent).not.toContain("our own software");
  await press("I agree, start the video call");
  expect(asked).toEqual(['/me/steps/stp_1/consents {"privacy":true,"biometric":false,"assistant":true,"language":"en"}']);
  expect(next).toHaveBeenCalled();
});
it("says what the assistant is given where the platform lets it know the details and has the camera picture looked at", async () => {
  await welcome({ call: { ...OFFER, ready: false, knows: true, watches: true } });
  expect(page.textContent).toMatch(/It is given the details that software read from your document.*nothing counts until you have checked and confirmed it on the page yourself.*outside services named below.*our own software on our own servers looks at the live picture.*not stored and are not sent to any other company\.In a chat/s);
  expect(page.textContent).not.toContain("Do not say or write numbers");
});
it("goes on without the assistant on a no, and says nothing of it where there is none", async () => {
  await welcome({ call: { ...OFFER, ready: false } });
  await press("Continue without the assistant");
  expect(asked).toEqual(['/me/steps/stp_1/consents {"privacy":true,"biometric":false,"assistant":false,"language":"en"}']);
  asked.length = 0;
  await welcome({});
  expect(page.textContent).not.toContain("assistant");
  await press("Save my choices");
  expect(asked).toEqual(['/me/steps/stp_1/consents {"privacy":true,"biometric":false,"assistant":false,"language":"en"}']);
});

// ---- The AI officer leads

const CHOICE: CurrentStep = { id: "stp_2", type: "DOCUMENT_SELECTION", problem: null, checking: false, opened: false, suggested: null, proposed: null, watched: false };
const VIEW = {
  case_id: "case_1", status: "IN_PROGRESS", language: "en", due_at: null, account: "sara", platform: { name: "Example", support_url: "https://example.test/help", return_url: "https://example.test", login_url: "https://example.test/login" },
  retention_days: { face: 30, documents: 90 }, documents: [{ type: "NATIONAL_ID", back: true }, { type: "PASSPORT", back: false }], document: null, reading: null, declaration: null,
  steps: [{ id: "stp_1", type: "DEVICE_CHECK", done: true }, { id: "stp_2", type: "DOCUMENT_SELECTION", done: false }, { id: "stp_3", type: "DOCUMENT_ANALYSIS", done: false }],
  current_step: CHOICE, call: { ...OFFER, agreed: true },
} satisfies Verification;
/** What the server sends into the room. It has no sender. */
const told = async (room: FakeRoom, from?: object, topic = "kyc.changed"): Promise<void> => {
  await act(async () => {
    room.emit("dataReceived", new Uint8Array([1]), from, 0, topic);
    await vi.advanceTimersByTimeAsync(0);
  });
  await settle();
};
const QUESTION = "Which document do you have?";
/** Without the page's own head, which has the choice of light and dark. */
const inPage = (): string[] => buttons().filter((b) => b !== "Light / Dark");
const lead = async (): Promise<FakeRoom> => {
  verification = VIEW;
  await draw();
  await settle();
  // The user agreed to the assistant with the privacy notice, so it comes by itself.
  expect(asked).toEqual([started("voice", "en")]);
  const room = FakeRoom.last!;
  act(() => room.join());
  return room;
};

it("shows the officer alone while it leads, and of a step only what the officer has opened", async () => {
  const room = await lead();
  // No form, no list of steps and no bar: the officer says where the user is.
  expect(page.textContent).not.toContain(QUESTION);
  expect(page.querySelector("[role=progressbar]")).toBeNull();
  expect(page.querySelector("nav")).toBeNull();
  expect(inPage()).toEqual(["Chat", "Voice call", "Video call", "Mute microphone", "End call", "Help or another way", "Continue without the assistant"]);

  // The officer opens the choice of document with what the user said. The server says that something has changed, and the page asks what.
  verification = { ...VIEW, current_step: { ...CHOICE, opened: true, suggested: { type: "PASSPORT", country: "IR" } } };
  await told(room);
  expect(page.textContent).toContain(QUESTION);
  expect(page.textContent).toContain("This is what you told the assistant.");
  expect(page.querySelector<HTMLSelectElement>("main select")!.value).toBe("IR");
  expect(page.querySelector("[role=progressbar]")).toBeNull();
  expect(buttons()).not.toContain("Continue without the assistant");
  expect(asked).toHaveLength(1);

  // The user confirms there. The step is done, so its interface is gone, and the officer is alone again.
  verification = { ...VIEW, document: { country: "IR", type: "PASSPORT" }, current_step: { id: "stp_3", type: "DOCUMENT_ANALYSIS", problem: null, checking: false, opened: false, suggested: null, proposed: null, watched: false } };
  await press("Continue");
  expect(asked.at(-1)).toBe('/me/steps/stp_2/document {"country":"IR","type":"PASSPORT"}');
  expect(page.textContent).not.toContain(QUESTION);
  // The session goes on as it is.
  expect(inPage().slice(0, 5)).toEqual(["Chat", "Voice call", "Video call", "Mute microphone", "End call"]);
  expect(buttons()).toContain("Continue without the assistant");
  expect(FakeRoom.all).toHaveLength(1);
  expect(room.disconnect).not.toHaveBeenCalled();
});
it("closes what the officer takes away again, and finds by itself what it was not told of", async () => {
  const room = await lead();
  verification = { ...VIEW, current_step: { ...CHOICE, opened: true } };
  await told(room);
  expect(page.textContent).toContain(QUESTION);
  verification = VIEW;
  await told(room);
  expect(page.textContent).not.toContain(QUESTION);
  // The message got lost: the page asks every few seconds while the officer leads.
  verification = { ...VIEW, current_step: { ...CHOICE, opened: true } };
  await settle(5000);
  expect(page.textContent).toContain(QUESTION);
});
it("believes only the server that something has changed", async () => {
  const room = await lead();
  const before = looked;
  // Whoever writes in a chat may send data into the room. It is not the server, so nothing is asked.
  await told(room, { identity: "someone" });
  await told(room, undefined, "other");
  expect(looked).toBe(before);
  await told(room);
  expect(looked).toBe(before + 1);
});
it("shows the steps by itself again as soon as the session is over", async () => {
  await lead();
  await press("Continue without the assistant");
  expect(asked.at(-1)).toContain("/me/call/end");
  expect(page.textContent).toContain(QUESTION);
  expect(page.querySelector("[role=progressbar]")).not.toBeNull();
  expect(page.querySelector("nav")).not.toBeNull();
  // It was sent away, so it does not come back by itself.
  await settle(20_000);
  expect(buttons()).not.toContain("End call");
  expect(asked.filter((a) => a.startsWith("/me/call {"))).toHaveLength(1);
});
