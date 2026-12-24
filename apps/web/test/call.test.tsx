// @vitest-environment happy-dom
import { act, useLayoutEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ApiProvider } from "@kyc/ui/api";
import { useCall, type VoiceCall } from "../src/components/useCall";

type Listener = (...args: unknown[]) => void;
/** Stands for LiveKit's room. The test decides when the officer comes and goes. */
class FakeRoom {
  static last: FakeRoom | null = null;
  readonly remoteParticipants = new Map<string, unknown>();
  readonly localParticipant = { identity: "user", publishTrack: vi.fn(async () => undefined) };
  readonly disconnect = vi.fn(async () => undefined);
  readonly connect = vi.fn(async () => undefined);
  readonly startAudio = vi.fn(async () => undefined);
  canPlaybackAudio = true;
  text: ((reader: AsyncIterable<string>, from: { identity: string }) => void) | null = null;
  private readonly listeners = new Map<string, Listener>();
  constructor() { FakeRoom.last = this; }
  on(event: string, listener: Listener): this { this.listeners.set(event, listener); return this; }
  emit(event: string, ...args: unknown[]): void { this.listeners.get(event)?.(...args); }
  registerTextStreamHandler(_: string, handler: NonNullable<FakeRoom["text"]>): void { this.text = handler; }
  join(): void { this.remoteParticipants.set("officer", {}); this.emit("participantConnected"); }
}
const microphone = { isMuted: false, stop: vi.fn(), mute: vi.fn(async () => { microphone.isMuted = true; }), unmute: vi.fn(async () => { microphone.isMuted = false; }) };
const openMicrophone = vi.fn(async () => microphone);
vi.mock("livekit-client", () => ({
  Room: FakeRoom, createLocalAudioTrack: () => openMicrophone(), Track: { Kind: { Audio: "audio" } },
  RoomEvent: { TrackSubscribed: "trackSubscribed", TrackUnsubscribed: "trackUnsubscribed", ParticipantConnected: "participantConnected", ParticipantDisconnected: "participantDisconnected", ParticipantAttributesChanged: "participantAttributesChanged", AudioPlaybackStatusChanged: "audioPlaybackChanged", Disconnected: "disconnected" },
}));

let call: VoiceCall;
let root: Root;
const asked: string[] = [];
let answer: () => Response;
function Page(): null {
  const now = useCall();
  useLayoutEffect(() => { call = now; });
  return null;
}
const settle = (ms = 0): Promise<void> => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const begin = async (): Promise<void> => {
  act(() => call.start("fa-IR"));
  await vi.dynamicImportSettled();
  await settle();
};

beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.useFakeTimers();
  vi.clearAllMocks();
  microphone.isMuted = false;
  FakeRoom.last = null;
  asked.length = 0;
  answer = () => Response.json({ url: "wss://rtc.test", token: "t" }, { status: 201 });
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
    asked.push(`${url.slice("https://api.test/v1".length)} ${String(init.body)}`);
    return url.endsWith("/end") ? new Response(null, { status: 204 }) : answer();
  }));
  root = createRoot(document.createElement("div"));
  await act(async () => root.render(<ApiProvider origin="https://api.test"><Page /></ApiProvider>));
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("connects, follows the officer and hangs up", async () => {
  await begin();
  expect(asked).toEqual(['/me/call {"consent":true,"language":"fa-IR"}']);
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
it.each([[409, "CALL_LIMIT", "limit"], [409, "CALL_UNAVAILABLE", "failed"], [503, "CALL_UNAVAILABLE", "failed"]])("says why there is no call: %i %s", async (status, code, note) => {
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
