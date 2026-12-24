// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Providers } from "../src/components/Providers";
import { Recordings } from "../src/components/Recordings";
import type { Recording, TimelineEntry } from "../src/types";

const at = (s: number): string => new Date(Date.parse("2026-12-24T10:00:00.000Z") + s * 1000).toISOString();
const part = (id: string, kind: string, from: number, length: number) => ({ id, kind, status: "COMPLETED", error: null, started_at: at(from), duration_ms: length * 1000, size_bytes: 5_000_000, sha256: "ab".repeat(32) });
const recording: Recording = {
  id: "rec_1", status: "COMPLETED", mode: "video", transcript: true, lines: 2, started_at: at(-1), ended_at: at(61), delete_after: null,
  parts: [part("part_call", "CALL", 0, 60), part("part_face", "FACE", 20, 10)],
};
const lines = [
  { id: "line_1", speaker: "officer", started_at: at(2), ended_at: at(4), text: "سلام، من یک دستیار هوش مصنوعی هستم.", confidence: null, step: null },
  { id: "line_2", speaker: "user", started_at: at(22), ended_at: at(24), text: "سلام", confidence: 0.4, step: null },
];
const timeline = [
  { at: at(25), type: "step.done", actor: "user", data: {} },
  { at: at(500), type: "step.late", actor: "user", data: {} },
] as unknown as TimelineEntry[];

let root: Root;
let page: HTMLElement;
let asked: string[];
let list: Recording[];
let refuse = false;
const button = (text: string): HTMLButtonElement => [...page.querySelectorAll("button")].find((b) => b.textContent.includes(text))!;
const press = (text: string): Promise<void> => act(async () => { button(text).click(); await vi.advanceTimersByTimeAsync(0); });
const file = (id: string): HTMLMediaElement => page.querySelector(`[src$="/parts/${id}"]`)!;

beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.useFakeTimers();
  asked = [];
  list = [recording];
  refuse = false;
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const path = url.slice("https://api.test/v1".length);
    asked.push(`${init?.method ?? "GET"} ${path}${init?.body ? ` ${String(init.body)}` : ""}`);
    if (path.endsWith("/access")) return refuse ? Response.json({ error: { code: "NOT_FOUND", message: "" } }, { status: 404 }) : Response.json({ expires_at: at(1800) });
    return Response.json(path.endsWith("/transcript") ? { lines } : list);
  }));
  // The files themselves cannot play here. The state of each one is kept as a browser would.
  const paused = new WeakMap<HTMLMediaElement, boolean>();
  const place = new WeakMap<HTMLMediaElement, number>();
  for (const [name, property] of Object.entries({
    readyState: { get: () => 4 }, ended: { get: () => false },
    paused: { get(this: HTMLMediaElement) { return paused.get(this) ?? true; } },
    currentTime: { get(this: HTMLMediaElement) { return place.get(this) ?? 0; }, set(this: HTMLMediaElement, to: number) { place.set(this, to); } },
    play: { value(this: HTMLMediaElement) { paused.set(this, false); return Promise.resolve(); } },
    pause: { value(this: HTMLMediaElement) { paused.set(this, true); } },
  })) Object.defineProperty(HTMLMediaElement.prototype, name, { ...property, configurable: true });
  page = document.createElement("div");
  root = createRoot(page);
});
afterEach(() => { act(() => root.unmount()); vi.useRealTimers(); vi.unstubAllGlobals(); });
const draw = (): Promise<void> => act(async () => {
  root.render(<Providers origin="https://api.test" language="en" chosen theme=""><Recordings caseId="ver_1" timeline={timeline} describe={(e) => `Event ${e.type}`} /></Providers>);
  await vi.advanceTimersByTimeAsync(0);
});

it("loads nothing of a recording before a reason was given and accepted", async () => {
  await draw();
  expect(asked).toEqual(["GET /verification-cases/ver_1/recordings"]);
  expect(page.querySelector("audio, video")).toBeNull();
  refuse = true;
  await press("Open");
  expect(asked[1]).toMatch(/^POST \/recordings\/rec_1\/access \{"reason":".{5,}"\}$/);
  expect(asked).toHaveLength(2);
  expect(page.querySelector("audio, video")).toBeNull();
  expect(page.querySelector("[role=alert]")).not.toBeNull();
});

it("plays the call and the picture from their places when a sentence is pressed", async () => {
  await draw();
  await press("Open");
  expect(file("part_call").tagName).toBe("AUDIO");
  expect(file("part_face").tagName).toBe("VIDEO");
  expect(file("part_face").className).toBe("hidden");
  await press("سلام، من");
  expect(file("part_call").currentTime).toBe(2);
  await press("User");
  expect([file("part_call").currentTime, file("part_face").currentTime]).toEqual([22, 2]);
  expect(file("part_face").className).not.toBe("hidden");
  expect(page.querySelector("[aria-current]")?.textContent).toContain("uncertain");
  await press("Play");
  expect([file("part_call").paused, file("part_face").paused]).toEqual([false, false]);
  await press("Pause");
  expect([file("part_call").paused, file("part_face").paused]).toEqual([true, true]);
});

it("shows what happened during the call, and nothing from later", async () => {
  await draw();
  await press("Open");
  expect(page.textContent).toContain("Event step.done");
  expect(page.textContent).not.toContain("Event step.late");
});

it("says that parts are missing, and offers nothing to open when there is nothing", async () => {
  list = [{ ...recording, status: "PARTIAL", parts: [recording.parts[0]!, { ...recording.parts[1]!, status: "FAILED", error: "RECORDER_LOST" }] }];
  await draw();
  await press("Open");
  expect(page.querySelector("section")?.textContent).toContain("This recording is not complete. The recorder stopped unexpectedly");
  expect(file("part_face")).toBeNull();
  act(() => root.unmount());
  root = createRoot(page);
  list = [{ ...recording, status: "DELETED", lines: 0, parts: [] }];
  await draw();
  expect(button("Open")).toBeUndefined();
});

it("closes the player when the files are refused", async () => {
  await draw();
  await press("Open");
  await act(async () => { file("part_call").dispatchEvent(new Event("error")); });
  expect(page.textContent).toContain("cannot be played any more");
  await press("Close");
  expect(page.querySelector("audio, video")).toBeNull();
});
