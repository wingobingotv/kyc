// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Actions } from "../src/components/Actions";
import { Declarations, Results } from "../src/components/Checks";
import { Files } from "../src/components/Files";
import { IdentitySettings, type DeclarationSettings, type SpeechSettings } from "../src/components/IdentitySettings";
import { Providers } from "../src/components/Providers";
import en from "../src/locales/en.json";
import type { CaseSummary, CheckResult, EvidenceItem, Me, SpokenDeclaration } from "../src/types";

let me: Me;
vi.mock("../src/components/Shell", () => ({ useMe: () => me, usePageTitle: () => undefined }));
vi.mock("next/navigation", () => ({ usePathname: () => "/settings" }));

let root: Root;
let page: HTMLElement;
let asked: { what: string; body: unknown }[];
let answers: Record<string, () => Response>;
const TEMPLATE = "I, {name}, confirm that this {platform} account is mine. My code is {code}.";
const templates = { "fa-IR": TEMPLATE, ar: TEMPLATE, en: TEMPLATE, fr: TEMPLATE };
const declaration: DeclarationSettings = { required: true, max_seconds: 30, templates, default_templates: templates, workflows: [{ workflow_id: "standard_identity_verification", required: null }] };
const speech: SpeechSettings = { declarations: "own", elevenlabs_permission: null, elevenlabs_keep_nothing: true, ready: { own: true, elevenlabs: false } };

const draw = (what: ReactNode): Promise<void> => act(async () => {
  root.render(<Providers origin="https://api.test" language="en" chosen theme="">{what}</Providers>);
  await new Promise((done) => setTimeout(done));
});
const settle = (): Promise<void> => act(async () => { await new Promise((done) => setTimeout(done)); });
const press = async (text: string, nth = 0): Promise<void> => {
  const found = [...page.querySelectorAll("button")].filter((b) => b.textContent === text)[nth];
  if (!found) throw new Error(`No button "${text}" in: ${page.textContent}`);
  await act(async () => found.click());
  await settle();
};
const pick = (title: string): Promise<void> => act(async () => { [...page.querySelectorAll("label")].find((l) => l.textContent.startsWith(title))!.querySelector("input")!.click(); });
/** As a person types: React listens to the browser's own setter. */
const type = (field: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement, value: string): Promise<void> => act(async () => {
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field) as object, "value")!.set!.call(field, value);
  field.dispatchEvent(new Event(field instanceof HTMLSelectElement ? "change" : "input", { bubbles: true }));
});

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  me = { name: "A", role: "TENANT_ADMIN", platform: "Example", may: { decide: false, read: true, openEvidence: false, operate: true, audit: true, settings: true } };
  asked = [];
  answers = { "GET /admin/settings/declaration": () => Response.json(declaration), "GET /admin/settings/speech": () => Response.json(speech) };
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const what = `${init?.method ?? "GET"} ${url.slice("https://api.test/v1".length)}`;
    asked.push({ what, body: init?.body ? JSON.parse(String(init.body)) : null });
    return answers[what]?.() ?? Response.json({});
  }));
  page = document.body.appendChild(document.createElement("div"));
  root = createRoot(page);
});
afterEach(async () => {
  await act(async () => root.unmount());
  page.remove();
  vi.unstubAllGlobals();
});

it("saves the declaration for the platform and for one workflow, and shows which sentence is wrong", async () => {
  await draw(<IdentitySettings />);
  await type(page.querySelector("select")!, "false");
  await type(page.querySelector<HTMLTextAreaElement>("textarea[lang=en]")!, "I, {name}, confirm that this account is mine and nobody else's.");
  answers["POST /admin/settings/declaration"] = () => Response.json({ error: { code: "VALIDATION_FAILED", details: [{ field: "templates.en", rule: "PLACE_PLATFORM" }] } }, { status: 400 });
  await press("Save");
  expect(page.textContent).toContain("{platform} must appear exactly once.");
  await press("Use the original text");
  answers["POST /admin/settings/declaration"] = () => Response.json(declaration);
  await press("Save");
  expect(asked.at(-1)!.body).toEqual({ required: true, max_seconds: 30, templates, workflows: [{ workflow_id: "standard_identity_verification", required: false }] });
  expect(page.textContent).toContain("Saved.");
});

it("asks where the permission is filed before another company may listen, and says when the server is not ready for it", async () => {
  await draw(<IdentitySettings />);
  const permission = (): HTMLInputElement => page.querySelector<HTMLInputElement>("input[maxlength='200']")!;
  expect(permission().required).toBe(false);
  await pick("ElevenLabs");
  expect(permission().required).toBe(true);
  expect(page.textContent).toContain("The server is not set up for this yet");
  expect(page.textContent).toContain("check your contract");
  await type(permission(), " Email of 2026-12-20 ");
  answers["POST /admin/settings/speech"] = () => Response.json(speech);
  await press("Save", 1);
  expect(asked.at(-1)!.body).toEqual({ declarations: "elevenlabs", elevenlabs_permission: "Email of 2026-12-20", elevenlabs_keep_nothing: true });
});

it("keeps the settings from everybody else", async () => {
  me = { ...me, may: { ...me.may, settings: false } };
  await draw(<IdentitySettings />);
  expect(asked).toEqual([]);
  expect(page.querySelector("form")).toBeNull();
});

const step = (type: string, status: string, code: string | null = null): CaseSummary["steps"][number] => ({ id: type, type, status, attempts: 0, code });
const summary = (status: string, steps: CaseSummary["steps"]): CaseSummary => ({ case_id: "ver_1", case_version: 4, status, external_user_id: "u", reason_code: "R", priority: "NORMAL", created_at: "", due_at: null, steps });
it("switches the declaration for one case only", async () => {
  await draw(<Actions c={summary("IN_PROGRESS", [step("VIDEO_DECLARATION", "PENDING")])} onDone={() => undefined} />);
  await press("Drop the declaration");
  await type(page.querySelector("dialog select") as HTMLSelectElement, "USER_CANNOT");
  await act(async () => page.querySelector("form")!.requestSubmit());
  await settle();
  expect(asked).toEqual([{ what: "POST /verification-cases/ver_1/declaration", body: { expected_version: 4, reason_code: "USER_CANNOT", required: false } }]);
});
it("does not ask again for what the user has handed to a person", async () => {
  me = { ...me, may: { ...me.may, decide: true, operate: false } };
  await draw(<Actions c={summary("UNDER_REVIEW", [step("ACTIVE_LIVENESS", "NEEDS_REVIEW", "HUMAN_ALTERNATIVE"), step("PASSIVE_LIVENESS", "NEEDS_REVIEW", "BIOMETRIC_DECLINED"), step("VIDEO_DECLARATION", "NOT_APPLICABLE")])} onDone={() => undefined} />);
  await press("Ask to repeat");
  expect([...page.querySelectorAll<HTMLInputElement>("dialog input")].map((i) => i.name)).toEqual(["VIDEO_DECLARATION"]);
});

it("plays a video, and shows a picture as a picture", async () => {
  const file = (id: string, kind: string, content_type: string): EvidenceItem => ({ id, kind, content_type, sha256: "ab".repeat(32), version: 1, superseded: false, deleted: false, created_at: "2026-12-24T10:00:00Z" });
  answers["POST /evidence/a/access-token"] = answers["POST /evidence/b/access-token"] = () => Response.json({ url: "https://api.test/v1/evidence-content/x" });
  await draw(<Files items={[file("a", "SELFIE", "image/jpeg"), file("b", "DECLARATION", "video/webm")]} />);
  await press("Open the current files");
  expect(page.querySelectorAll("video")).toHaveLength(1);
  expect(page.querySelector("video")!.getAttribute("aria-label")).toContain("Declaration video");
  expect(page.querySelectorAll("[role=img]")).toHaveLength(1);
});

it("shows what was found with its number, and what was heard beside the sentence", async () => {
  const result: CheckResult = { id: "res_1", step: "FACE_MATCHING", subject: "DOCUMENT:SELFIE", evidence_ids: [], verdict: "INCONCLUSIVE", score: 0.3149, engine: "kyc-engine", engine_version: "1", model_version: "auraface", threshold_version: "2026-12-24", quality: { eyes_first: 61.04 }, codes: ["NOT_CLEAR"], at: "2026-12-24T10:00:00Z" };
  const spoken: SpokenDeclaration = { id: "d", language: "en", evidence_id: "b", received_at: "2026-12-24T10:00:00Z", checked_at: "2026-12-24T10:00:09Z", seconds: 9.4, text: "I, Test Person", heard: "I test a person", heard_by: "whisper", confidence: 0.81, code_heard: true, name_heard: false, sentence_heard: null };
  await draw(<><Results items={[result]} /><Declarations items={[spoken]} /></>);
  for (const text of ["Document photo and face photo", "No clear result", "0.31", "compare the faces yourself", "2026-12-24", "I, Test Person", "I test a person", "% certain", "Code: heard", "Name: not clearly heard", "Whole sentence: not checked"]) expect(page.textContent).toContain(text);
});

it("has words for everything the engine and the API can report", () => {
  const source = (path: string): string => readFileSync(join(import.meta.dirname, "../..", path), "utf8");
  const engine = ["documents", "people"].map((name) => source(`engine/kyc_engine/${name}.py`)).join("\n");
  const said = [...engine.matchAll(/(?:codes=\[|codes\.append\(|problem=|\*codes, |, \[)"([A-Z_]{4,})"/g)].map((m) => m[1]!);
  const checks = [...source("api/src/services/declarations.ts").matchAll(/(?:retry|review): "([A-Z_]+)"/g)].map((m) => m[1]!);
  expect(said.length).toBeGreaterThan(20);
  expect([...new Set([...said, ...checks])].filter((c) => !(`code.${c}` in en))).toEqual([]);
});
