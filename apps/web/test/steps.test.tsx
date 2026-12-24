// @vitest-environment happy-dom
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { DeclarationStep } from "../src/components/DeclarationStep";
import { DetailsStep } from "../src/components/DetailsStep";
import { advise } from "../src/components/guide";
import { MovementStep } from "../src/components/MovementStep";
import { Providers } from "../src/components/Providers";
import type { CurrentStep, StepProps, Verification } from "../src/types";

const filmed: string[] = [];
let ended: () => void;
const camera = { stream: { current: {} }, video: { current: null }, retry: vi.fn(), take: vi.fn() };
vi.mock("../src/components/camera", async (original) => ({
  ...(await original<object>()),
  useCamera: (_: string, on: boolean) => ({ ...camera, state: on ? "ready" : "starting" }),
  filmSheet: async () => { filmed.push("sheet"); return new Blob(["sheet"]); },
  record: () => {
    filmed.push("video");
    return { film: new Promise<Blob>((resolve) => { ended = () => resolve(new Blob(["video"], { type: "video/webm" })); }), stop: () => ended() };
  },
}));

let root: Root;
let page: HTMLElement;
const asked: { path: string; body: unknown }[] = [];
let answers: Record<string, (() => Response)[]>;
const next = vi.fn(async () => undefined);
const call = { hush: vi.fn(), borrow: () => null };
const BASE = { platform: { name: "Example" }, retention_days: { face: 30, documents: 90 }, document: { country: "IR", type: "NATIONAL_ID" }, reading: null, declaration: null };
const STEP: CurrentStep = { id: "stp_1", type: "ANY", problem: null, checking: false } as CurrentStep;
const draw = (Step: (props: StepProps) => ReactNode, view: Partial<Verification> = {}, step: Partial<CurrentStep> = {}): Promise<void> =>
  act(async () => root.render(<Providers origin="https://api.test" language="en" chosen theme=""><Step view={{ ...BASE, ...view } as Verification} step={{ ...STEP, ...step }} next={next} call={call} /></Providers>));
const settle = (ms = 0): Promise<void> => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const button = (text: string): HTMLButtonElement => {
  const found = [...document.querySelectorAll("button")].find((b) => b.textContent.includes(text));
  if (!found) throw new Error(`No button "${text}" in: ${document.body.textContent}`);
  return found;
};
const press = async (text: string): Promise<void> => {
  await act(async () => button(text).click());
  await settle();
};
const refuse = (status: number, code: string) => (): Response => Response.json({ error: { code, details: [] } }, { status });

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.useFakeTimers();
  vi.clearAllMocks();
  filmed.length = asked.length = 0;
  answers = {};
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
    const path = url.slice("https://api.test/v1/me/steps/stp_1".length);
    asked.push({ path, body: typeof init.body === "string" ? JSON.parse(init.body) : init.body });
    return answers[path]?.shift()?.() ?? new Response(null, { status: 204 });
  }));
  page = document.body.appendChild(document.createElement("div"));
  root = createRoot(page);
});
afterEach(async () => {
  await act(async () => root.unmount());
  page.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const challenge = (action: string, position: number) => (): Response => Response.json({ challenge: { id: `chl_${position}`, action, position, total: 3, expires_at: "" } });
it("asks for one movement after the other, and films only after the user could read it", async () => {
  answers = {
    "/challenge": [challenge("TURN_LEFT", 1), challenge("SMILE", 2)],
    "/movement": [() => Response.json({ accepted: true, problem: null, finished: false }), () => Response.json({ accepted: true, problem: null, finished: true })],
  };
  await draw(MovementStep);
  expect(asked).toEqual([]);
  await press("Turn on the camera");
  await press("Start");
  expect(page.textContent).toContain("Turn your head to the left");
  expect(filmed).toEqual([]);
  await settle(1800);
  expect(filmed).toEqual(["sheet"]);
  expect(page.textContent).toContain("Smile broadly");
  expect(next).not.toHaveBeenCalled();
  await settle(1800);
  expect(asked.map((a) => a.path)).toEqual(["/challenge", "/movement", "/challenge", "/movement"]);
  expect(asked[1]!.body).toBeInstanceOf(Blob);
  expect(next).toHaveBeenCalledOnce();
});
it("stops after a movement that was not seen, and says what to do", async () => {
  answers = { "/challenge": [challenge("LOOK_UP", 1)], "/movement": [() => Response.json({ accepted: false, problem: "MOVEMENT_NOT_SEEN", finished: false })] };
  await draw(MovementStep);
  await press("Turn on the camera");
  await press("Start");
  await settle(1800);
  expect(asked).toHaveLength(2);
  expect(next).toHaveBeenCalledOnce();
  await draw(MovementStep, {}, { problem: "MOVEMENT_NOT_SEEN" });
  expect(page.textContent).toContain("We could not see the movement");
  expect(button("Try again").disabled).toBe(false);
});
it("offers another way, and asks before taking it", async () => {
  await draw(MovementStep);
  await press("I cannot or do not want to do this");
  expect(asked).toEqual([]);
  await press("Continue without this step");
  expect(asked.map((a) => a.path)).toEqual(["/alternative"]);
  expect(next).toHaveBeenCalledOnce();
});

const sentence = (): Response => Response.json({ id: "dcl_1", text: "I am Test Person. My code is 4 8 2 9 1 7.", max_seconds: 30, expires_at: "" }, { status: 201 });
it("films the sentence, shows the film and sends it only then", async () => {
  answers = { "/declaration": [sentence] };
  await draw(DeclarationStep, { declaration: { outside: false } });
  expect(page.textContent).toContain("No outside company");
  await press("I agree, show me the sentence");
  expect(asked[0]!.body).toEqual({ consent: true, language: "en", outside: false });
  expect(page.textContent).toContain("4 8 2 9 1 7");
  await press("Start recording");
  expect(call.hush).toHaveBeenLastCalledWith(true);
  expect(button("I have finished").disabled).toBe(true);
  await settle(3000);
  await press("I have finished");
  expect(call.hush).toHaveBeenLastCalledWith(false);
  expect(asked).toHaveLength(1);
  await press("Send this video");
  expect(asked[1]!.path).toBe("/declarations/dcl_1/video");
  expect(asked[1]!.body).toBeInstanceOf(Blob);
  await draw(DeclarationStep, { declaration: { outside: false } }, { checking: true });
  expect(page.textContent).toContain("We are checking the video");
  await draw(DeclarationStep, { declaration: { outside: false } }, { problem: "CODE_NOT_HEARD" });
  expect(page.textContent).toContain("We could not understand the code");
  expect(page.textContent).not.toContain("4 8 2 9 1 7");
});
it("says it when another company listens, and records exactly that agreement", async () => {
  answers = { "/declaration": [sentence] };
  await draw(DeclarationStep, { declaration: { outside: true } });
  expect(page.textContent).toContain("ElevenLabs");
  await press("I agree, show me the sentence");
  expect(asked[0]!.body).toMatchObject({ outside: true });
});
it("stops by itself at the end of the time, and starts over when the sentence is too old", async () => {
  answers = { "/declaration": [sentence], "/declarations/dcl_1/video": [refuse(409, "DECLARATION_EXPIRED")] };
  await draw(DeclarationStep, { declaration: { outside: false } });
  await press("I agree, show me the sentence");
  await press("Start recording");
  await settle(30_250);
  await press("Send this video");
  expect(page.textContent).toContain("valid for a few minutes only");
  expect(button("I agree, show me the sentence").disabled).toBe(false);
});

it("fills in what was read, and asks the user to compare it", async () => {
  await draw(DetailsStep, { reading: { full_name: "مریم آزمایشی", document_number: "0012345679", date_of_birth: "1370/05/09", calendar: "persian" } });
  expect(page.textContent).toContain("Compare every letter and digit");
  const values = [...page.querySelectorAll<HTMLInputElement | HTMLSelectElement>("input:not([type=radio]), select")].map((i) => i.value);
  expect(values).toEqual(["مریم آزمایشی", "0012345679", "9", "5", "1370", "", "", ""]);
});

it("tells the user what would make the photo better", () => {
  const picture = (value: (x: number, y: number) => number): Uint8Array => Uint8Array.from({ length: 40 * 30 }, (_, i) => value(i % 40, Math.floor(i / 40)));
  const flat = (v: number): Uint8Array => picture(() => v);
  const text = picture((x) => (x % 4 < 2 ? 60 : 180));
  const see = (now: Uint8Array, before: Uint8Array | null = now): string => advise(now, before, 40, 30);
  expect([see(flat(20)), see(flat(240)), see(text, null), see(text, flat(120)), see(flat(120)), see(text)]).toEqual(["dark", "bright", "still", "still", "blurred", "good"]);
});
