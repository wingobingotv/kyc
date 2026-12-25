// @vitest-environment happy-dom
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { AuditLog, type AuditItem } from "../src/components/AuditLog";
import { CallSettings, type CallSettingsData } from "../src/components/CallSettings";
import { Costs, type CostData } from "../src/components/Costs";
import { Officers, type OfficerItem } from "../src/components/Officers";
import { Providers } from "../src/components/Providers";
import { Report, type Finding, type ReportData } from "../src/components/Report";
import { ReportSettings } from "../src/components/ReportSettings";
import { Services, type Service } from "../src/components/Services";
import { Staff, type StaffMember } from "../src/components/Staff";
import type { Me, Review } from "../src/types";

let me: Me;
vi.mock("../src/components/Shell", () => ({ useMe: () => me, usePageTitle: () => undefined }));
vi.mock("next/navigation", () => ({ usePathname: () => "/settings/calls" }));

let root: Root;
let page: HTMLElement;
let asked: { what: string; body: unknown }[];
let answers: Record<string, () => Response>;
const settle = (): Promise<void> => act(async () => { await new Promise((done) => setTimeout(done)); });
const draw = async (what: ReactNode, language: "en" | "fa" = "en"): Promise<void> => {
  await act(async () => root.render(<Providers origin="https://api.test" language={language} chosen theme="">{what}</Providers>));
  await settle();
};
/** Without the invisible marks that keep a number's own direction. */
const text = (): string => page.textContent.replace(/[\u2068\u2069]/g, "");
const click = async (el: HTMLElement | null | undefined): Promise<void> => { if (!el) throw new Error(`Nothing to click in: ${text()}`); await act(async () => el.click()); await settle(); };
const press = (name: string, last = false): Promise<void> => click([...page.querySelectorAll("button")].filter((b) => b.textContent === name || b.getAttribute("aria-label") === name).at(last ? -1 : 0));
const pick = (title: string): Promise<void> => click([...page.querySelectorAll("label")].find((l) => l.textContent.startsWith(title))?.querySelector("input"));
const field = (label: string): HTMLInputElement => {
  const found = [...page.querySelectorAll("label")].filter((l) => l.textContent.replace(/[\u2068\u2069]/g, "").startsWith(label)).map((l) => (l.htmlFor ? document.getElementById(l.htmlFor) : l.querySelector("input,select,textarea"))).find(Boolean);
  if (!found) throw new Error(`No field "${label}" in: ${text()}`);
  return found as HTMLInputElement;
};
const type = (el: HTMLElement, value: string): Promise<void> => act(async () => {
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el) as object, "value")!.set!.call(el, value);
  el.dispatchEvent(new Event(el instanceof HTMLSelectElement ? "change" : "input", { bubbles: true }));
});
const sent = (what: string): unknown => asked.findLast((a) => a.what === what)?.body;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  me = { name: "A", role: "TENANT_ADMIN", platform: "Example", may: { decide: false, read: true, openEvidence: false, operate: true, audit: true, settings: true } };
  asked = [];
  answers = {};
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const what = `${init?.method ?? "GET"} ${url.slice("https://api.test/v1".length)}`;
    asked.push({ what, body: init?.body ? JSON.parse(String(init.body)) : null });
    const found = Object.entries(answers).find(([path]) => what === path || what.startsWith(`${path}?`));
    return found?.[1]() ?? Response.json({});
  }));
  page = document.body.appendChild(document.createElement("div"));
  root = createRoot(page);
});
afterEach(async () => {
  await act(async () => root.unmount());
  page.remove();
  vi.unstubAllGlobals();
});

it("shows these pages to nobody without the right", async () => {
  me = { ...me, may: { ...me.may, settings: false, audit: false } };
  for (const what of [<CallSettings key="1" />, <Services key="2" />, <ReportSettings key="3" />, <Officers key="4" />, <Costs key="5" />, <Staff key="6" />, <AuditLog key="7" />]) {
    await draw(what);
    expect(text()).toContain("Your role does not allow this.");
  }
  expect(asked).toEqual([]);
});

const calls: CallSettingsData = {
  modes: ["voice"], hybrid_starts_with_video: false, fallback_to_voice: true, weak_network_seconds: 8, call_minutes: 10, video_minutes: 5,
  recording: { mode: "video", required: true, transcript: true, quality: "standard", retention_days: 90 },
  officer: { knows_details: true, camera_guidance: true, free_order: true }, ready: { calls: true, faces: false, recording: true, looks: false },
};
it("says when the server has no face for a video call, and saves calls and recording together", async () => {
  answers["GET /admin/settings/calls"] = answers["POST /admin/settings/calls"] = () => Response.json(calls);
  await draw(<CallSettings />);
  expect(text()).not.toContain("only a voice");
  await pick("Video call");
  expect(text()).toContain("only a voice");
  await pick("Record nothing");
  await press("Save");
  const { ready: _ready, ...rest } = calls;
  expect(_ready.faces).toBe(false);
  expect(sent("POST /admin/settings/calls")).toEqual({ ...rest, modes: ["voice", "video"], recording: { ...calls.recording, mode: "off", required: false, transcript: false } });
});

it("lets the platform set what the assistant knows and does, and says when nothing can look at the camera", async () => {
  answers["GET /admin/settings/calls"] = answers["POST /admin/settings/calls"] = () => Response.json(calls);
  await draw(<CallSettings />);
  // On, as the owner decided, and the server cannot do it: said where it is set.
  expect(text()).toContain("Until then the assistant does not guide at the camera.");
  await pick("Guides the user at the camera");
  expect(text()).not.toContain("Until then the assistant does not guide at the camera.");
  await pick("Knows the details of the document");
  await press("Save");
  const { ready: _ready, ...rest } = calls;
  expect(_ready.looks).toBe(false);
  expect(sent("POST /admin/settings/calls")).toEqual({ ...rest, officer: { knows_details: false, camera_guidance: false, free_order: true } });
});

const service = (name: string, more: Partial<Service> = {}): Service => ({ name, configured: true, ok: true, code: null, checked_at: "2026-12-24T10:00:00Z", checking: false, offers: {}, ...more });
const services = [service("google", { offers: { models: [{ id: "gemini-x", name: "Gemini X" }] } }), service("openai", { configured: false, ok: null }), service("azure", { ok: false, code: "KEY_REFUSED", offers: { voices: [{ id: "fa-IR-X", name: "Dilara", language: "fa" }, { id: "fr-FR-X", name: "Denise", language: "fr" }] } }), service("elevenlabs")];
it("shows the state of each service, tests one, and saves an order with models", async () => {
  answers["GET /admin/providers"] = () => Response.json(services);
  answers["GET /admin/settings/providers"] = answers["POST /admin/settings/providers"] = () => Response.json({ language_model: [], hearing: [], speaking: [], answer_tokens: null, checks: "own" });
  await draw(<Services />);
  expect(text()).toContain("The key was refused");
  await press("Test: Azure Speech");
  expect(sent("POST /admin/providers/check")).toEqual({ name: "azure" });
  await type(page.querySelector("select[name=language_model]")!, "openai,google");
  expect(text()).toContain("Not set up on the server: OpenAI. Calls skip it.");
  await type(field("Model of Google Gemini"), "gemini-x");
  await press("Save");
  expect(sent("POST /admin/settings/providers")).toEqual({ language_model: [{ provider: "openai", model: null }, { provider: "google", model: "gemini-x" }], hearing: [], speaking: [], answer_tokens: null, checks: "own" });
});

it("an assistant gets a voice only from its own language, and a change names the version it was made from", async () => {
  const officer: OfficerItem = { id: "ofc_1", version: 4, title: "First", active: true, position: 1, voices: { "fa-IR": { name: "سارا", azure: null, elevenlabs: "gone", rate: 0.7 } }, workflows: [], avatar: null, manner: "" };
  answers["GET /admin/officers"] = () => Response.json([officer]);
  answers["GET /admin/providers"] = () => Response.json(services);
  answers["GET /rules"] = () => Response.json({ workflows: ["standard_identity_verification"] });
  await draw(<Officers />);
  await press("Change: First");
  expect([...field("Voice at Azure").querySelectorAll("option")].map((o) => o.textContent)).toEqual(["As set on the server", "Dilara"]);
  // A voice that the service no longer names is not lost by saving something else.
  expect(field("Voice at ElevenLabs").value).toBe("gone");
  await type(field("Voice at Azure"), "fa-IR-X");
  // This DOM calculates steps of 0.05 in binary and takes 0.7 for wrong. Browsers use decimals.
  page.querySelector("form")!.noValidate = true;
  await press("Save");
  expect(sent("POST /admin/officers/ofc_1")).toEqual({ expected_version: 4, title: "First", active: true, position: 1, voices: { "fa-IR": { name: "سارا", azure: "fa-IR-X", elevenlabs: "gone", rate: 0.7 } }, workflows: [], avatar: null, manner: "" });
});

it("never sends the report to another company without a filed permission", async () => {
  answers["GET /admin/settings/reports"] = answers["POST /admin/settings/reports"] = () => Response.json({ writer: "none", outside_permission: null, language: "fa", ready: { own: false, outside: false, model: null } });
  await draw(<ReportSettings />);
  await pick("Another company");
  expect(field("Where is the permission").required).toBe(true);
  expect(text()).toContain("reports have no summary for now");
  await type(field("Where is the permission"), "Contract 12");
  await press("Save");
  expect(sent("POST /admin/settings/reports")).toEqual({ writer: "outside", outside_permission: "Contract 12", language: "fa" });
});

const costs: CostData = {
  currency: "USD", monthly_budget: 100, monthly_fixed: 20, month: { name: "2026-12", cost: 85, missing: true }, total: { cost: 65, missing: true }, cases: 10, per_case: 6.5,
  lines: [{ provider: "google", model: "gemini-x", unit: "LLM_INPUT_TOKENS", amount: 1_500_000, cost: 1.5 }, { provider: "azure", model: "fa-IR-X", unit: "TTS_CHARACTERS", amount: 900, cost: null }],
  days: [{ day: "2026-12-01", cost: 0.0042, missing: false }], most: [{ case_id: "case_1", cost: 3, missing: false }],
};
it("shows a missing price as missing, never as free, and warns without stopping anything", async () => {
  answers["GET /admin/costs"] = () => Response.json(costs);
  answers["GET /admin/prices"] = () => Response.json([]);
  await draw(<Costs />);
  expect(text()).toContain("Price missing");
  expect(text()).toContain("at least $65.00");
  expect(text()).toContain("This month 85% of the budget is used. Calls go on.");
  expect(text()).toContain("$0.0042");
  await press("Enter a price");
  await type(field("Service"), "azure");
  await type(field("Price"), "15.5");
  await type(field("Valid from"), "2026-12-01");
  await press("Save");
  expect(sent("POST /admin/prices")).toEqual({ provider: "azure", model: null, unit: "TTS_CHARACTERS", price: 15.5, valid_from: "2026-12-01" });
});

it("shows new access details once, and offers nothing for one's own account", async () => {
  const person: StaffMember = { id: "adm_1", name: "Ada", email: "ada@example.com", panel: false, role: "REVIEWER", active: true, locked: false, me: false, last_sign_in: null, open_cases: 2, created_at: "2026-12-01T10:00:00Z" };
  answers["GET /admin/staff"] = () => Response.json([person, { ...person, id: "adm_2", name: "Bo", me: true }, { ...person, id: "adm_3", name: "Cy", email: null, panel: true }]);
  answers["POST /admin/staff/adm_1/access"] = () => Response.json({ password: "one-two-three", authenticator: "otpauth://totp/KYC:ada?secret=ABCDEFGH&issuer=KYC" });
  await draw(<Staff />);
  expect(page.querySelector("[aria-label='Change: Bo']")).toBeNull();
  await press("New access details: Ada");
  await press("New access details", true);
  expect(text()).toContain("one-two-three");
  expect(text()).toContain("ABCD EFGH");
  await press("Close");
  expect(text()).not.toContain("one-two-three");
  await press("Change: Ada");
  await pick("Senior reviewer");
  await press("Save");
  expect(sent("POST /admin/staff/adm_1")).toEqual({ role: "SENIOR_REVIEWER", active: true });
  // Someone who works in the platform's own panel has nothing to sign in with here, and can only review.
  expect(text()).toContain("Works in the platform's own panel");
  expect(page.querySelector("[aria-label='New access details: Cy']")).toBeNull();
  await press("Change: Cy");
  expect([...page.querySelectorAll("input[name='role']")].length).toBe(2);
});

it("pages through the audit log, and says where it was changed", async () => {
  const item: AuditItem = { seq: 7, at: "2026-12-24T10:00:00Z", actor_type: "admin", by: "Ada", action: "case.view", target_type: "case", target: "case_1", case_id: "case_1", data: { note: "x" } };
  answers["GET /admin/audit/filters"] = () => Response.json({ actions: ["case.view", "new.thing"], people: [{ id: "adm_1", name: "Ada" }] });
  answers["GET /admin/audit"] = () => Response.json({ items: [item], next_cursor: "7" });
  answers["POST /admin/audit/check"] = () => Response.json({ entries: 9, broken_at: 3 });
  await draw(<AuditLog />);
  expect([...field("Action").querySelectorAll("option")].map((o) => o.textContent)).toEqual(["All", "Case viewed", "new.thing"]);
  await press("Older");
  expect(asked.at(-1)!.what).toBe("GET /admin/audit?cursor=7");
  // Another filter starts again at the newest entry.
  await type(field("Who"), "adm_1");
  await settle();
  expect(asked.at(-1)!.what).toBe("GET /admin/audit?admin=adm_1");
  await press("Check that nothing was changed");
  expect(text()).toContain("From entry 3 on");
  await press("Details: 7");
  expect(page.querySelector("pre")!.textContent).toContain('"note": "x"');
});

const finding = (id: string, section: string, kind: Finding["kind"], code: string, values: Finding["values"], evidence: Finding["evidence"]): Finding => ({ id, section, kind, code, values, evidence });
const review = { case_id: "case_1", submitted_at: "2026-12-24T10:00:00Z", evidence: [{ id: "evd_1", kind: "SELFIE" }], results: [{ id: "res_1", step: "FACE_MATCHING" }], steps: [], document: null } as unknown as Review;
const report: ReportData = {
  waiting: false, versions: [{ version: 1, created_at: "2026-12-24T10:00:00Z" }],
  report: {
    id: "rep_1", version: 1, created_at: "2026-12-24T10:00:00Z", recommendation: { code: "FRAUD_INDICATORS", because: ["F1"] },
    findings: [
      finding("F1", "INCONSISTENCIES", "ENGINE", "ENGINE_SAYS", { code: "DIFFERENT_PERSON", step: "FACE_MATCHING" }, [{ type: "result", id: "res_1" }, { type: "evidence", id: "evd_1" }]),
      finding("F2", "FACE", "ENGINE", "RESULT", { subject: "DOCUMENT:SELFIE", step: "FACE_MATCHING", verdict: "FAIL", score: 0.1234, engine: "e", version: "1" }, [{ type: "result", id: "res_1" }]),
      finding("F3", "NEXT", "FACT", "COMPARE_FACES", {}, [{ type: "result", id: "res_1" }]),
    ],
    text: { status: "WRITTEN", language: "en", model: "m", dropped: 2, sentences: [{ section: "CONVERSATION", text: "The user reported a damaged card.", evidence: [{ type: "line", id: "line_1" }] }] },
  },
};
it("leads from every sentence to its evidence, and keeps the text of the AI apart", async () => {
  answers["GET /verification-cases/case_1/report"] = () => Response.json(report);
  await draw(<><Report c={review} /><p id="res_1" tabIndex={-1}>result</p><div id="conversations" tabIndex={-1} /></>);
  const ai = page.querySelector("section[aria-label='Summary written by AI']")!;
  expect(ai.textContent).toContain("The user reported a damaged card.");
  expect(ai.textContent.replace(/[\u2068\u2069]/g, "")).toContain("broke a rule: 2");
  expect(ai.textContent).not.toContain("Probably not the same person");
  expect(text()).toContain("The decision is yours.");
  expect(text()).toContain("Document photo and face photo: Problem found. Score: 0.12.");
  for (const item of page.querySelectorAll("li.grid")) expect(item.querySelectorAll("button").length).toBeGreaterThan(0);
  await press("Automatic checks: Face compared with document");
  expect(document.activeElement?.id).toBe("res_1");
  // The line is only on the page once the recording is open.
  await press("Transcript (open the recording first)");
  expect(document.activeElement?.id).toBe("conversations");
  await press("Write a new version");
  expect(asked.some((a) => a.what === "POST /verification-cases/case_1/report")).toBe(true);
});
it("speaks the reader's language, and has no button for a report before the user has finished", async () => {
  answers["GET /verification-cases/case_1/report"] = () => Response.json(report);
  await draw(<Report c={review} />, "fa");
  expect(text()).toContain("چهره را با عکس روی مدرک مقایسه کنید.");
  answers["GET /verification-cases/case_1/report"] = () => Response.json({ waiting: false, versions: [], report: null });
  await draw(<Report key="2" c={{ ...review, submitted_at: null }} />);
  expect(page.querySelector("button")!.disabled).toBe(true);
});
