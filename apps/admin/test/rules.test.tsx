// @vitest-environment happy-dom
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { fromDraft, inWords, toDraftGroup, type Condition } from "../src/components/condition";
import { NewCase } from "../src/components/NewCase";
import { Providers } from "../src/components/Providers";
import { Rules, type RuleItem, type RuleList } from "../src/components/Rules";
import { Signals, type RuleRun } from "../src/components/Signals";
import type { Me } from "../src/types";

let me: Me;
const went: string[] = [];
vi.mock("../src/components/Shell", () => ({ useMe: () => me, usePageTitle: () => undefined }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: (to: string) => went.push(to), replace: (to: string) => went.push(to) }) }));

let root: Root;
let page: HTMLElement;
let asked: { what: string; body: unknown }[];
let answers: Record<string, () => Response>;

const condition: Condition = { all: [{ fact: "withdrawal.amount", op: "gte", value: 500 }, { any: [{ fact: "country", op: "in", value: ["DE", "FR"] }, { fact: "kyc.verified", op: "eq", value: false }] }] };
const rule = {
  name: "Large withdrawal", mode: "watch", priority: 10, signals: ["WITHDRAWAL_REQUESTED"], condition, cooldown_hours: 24,
  action: { type: "VERIFY", workflow_id: "standard_identity_verification", reason_code: "LARGE_WITHDRAWAL", call_mode: "guided", due_days: 14, restriction_level: "NONE", redirect_after_login: true, send_email: true, priority: "NORMAL" },
} as const;
const item: RuleItem = { ...rule, signals: [...rule.signals], id: "rule_1", version: 3, outcomes: { WATCHED: 2 }, versions: [{ version: 3, at: "2026-12-01T10:00:00.000Z", by: "Ada", definition: { ...rule, signals: [...rule.signals] } }] };
const list: RuleList = { items: [item], workflows: ["standard_identity_verification"], known: { signals: ["WITHDRAWAL_REQUESTED"], facts: [{ name: "kyc.verified", type: "boolean" }] } };
const run: RuleRun = {
  id: "run_1", at: "2026-12-01T10:00:00.000Z", rule: { id: "rule_1", name: "Large withdrawal", version: 3 }, external_user_id: "player-1", signal: { id: "sig_1", type: "WITHDRAWAL_REQUESTED", occurred_at: "2026-12-01T09:59:00.000Z", attributes: { "withdrawal.amount": 900 } },
  outcome: "INVESTIGATE", code: "LARGE_WITHDRAWAL", case_id: null, waiting: true, closed: null,
};

const settle = (): Promise<void> => act(async () => { await new Promise((done) => setTimeout(done)); });
const draw = async (what: ReactNode): Promise<void> => {
  await act(async () => root.render(<Providers origin="https://api.test" language="en" chosen theme="">{what}</Providers>));
  await settle();
};
const button = (text: string): HTMLButtonElement => {
  const found = [...page.querySelectorAll("button")].find((b) => b.textContent === text);
  if (!found) throw new Error(`No button "${text}" in: ${page.textContent}`);
  return found;
};
const press = async (text: string): Promise<void> => {
  await act(async () => button(text).click());
  await settle();
};
const field = <T extends HTMLElement>(label: string): T => {
  const found = [...page.querySelectorAll("label")].find((l) => l.textContent === label);
  const el = found ? document.getElementById(found.htmlFor) : page.querySelector(`[aria-label="${label}"]`);
  if (!el) throw new Error(`No field "${label}"`);
  return el as T;
};
const type = (el: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement, value: string): Promise<void> => act(async () => {
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el) as object, "value")!.set!.call(el, value);
  el.dispatchEvent(new Event(el instanceof HTMLSelectElement ? "change" : "input", { bubbles: true }));
});

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  me = { name: "A", role: "TENANT_ADMIN", platform: "Example", may: { decide: false, read: true, openEvidence: false, operate: true, audit: true, settings: true } };
  asked = [];
  went.length = 0;
  answers = { "GET /rules": () => Response.json(list), "GET /rule-runs?limit=50&open=true": () => Response.json({ items: [run], next_cursor: null }) };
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

it("gives a condition back unchanged after it was opened in the editor, and writes it in one line", () => {
  const numbers: Condition = { any: [{ fact: "level", op: "in", value: [1, 2] }, { fact: "vip", op: "eq", value: true }] };
  expect(fromDraft(toDraftGroup(condition))).toEqual(condition);
  expect(fromDraft(toDraftGroup(numbers))).toEqual(numbers);
  expect(inWords(condition, { all: "and", any: "or" })).toBe("withdrawal.amount ≥ 500 and (country ∈ {DE, FR} or kyc.verified = false)");
});

it("shows what a rule would have done before it is saved, and saves exactly what was tried", async () => {
  await draw(<Rules />);
  await press("Edit");
  const first = page.querySelector<HTMLInputElement>("fieldset input[type=number]")!;
  await type(first, "900");
  answers["POST /rules/test"] = () => Response.json({ checked: 12, more: false, items: [{ outcome: "CASE_CREATED", compared: [{ fact: "withdrawal.amount", op: "gte", value: 900, actual: 950, met: true }], signal_id: "sig_9", external_user_id: "player-9", type: "WITHDRAWAL_REQUESTED", at: "2026-12-01T10:00:00.000Z" }] });
  await press("Try with the last 30 days");
  expect(page.textContent).toContain("Nothing was saved and nobody was contacted.");
  expect(page.textContent).toContain("withdrawal.amount = 950 (≥ 900)");
  const tried = (asked.at(-1)!.body as { rule: object }).rule;
  await press("Save");
  const saved = asked.find((a) => a.what === "POST /rules/rule_1")!.body;
  expect(saved).toEqual({ expected_version: 3, ...tried });
  expect(saved).toMatchObject({ ...rule, condition: { all: [{ fact: "withdrawal.amount", op: "gte", value: 900 }, condition.all[1]] } });
});

it("a new rule only watches until someone switches it on", async () => {
  await draw(<Rules />);
  await press("Add a rule");
  expect(page.querySelector<HTMLInputElement>("input[name=mode]:checked")!.closest("label")!.textContent).toContain("Only watch");
});

it("a senior reviewer can try a rule but not save it", async () => {
  me = { ...me, role: "SENIOR_REVIEWER", may: { ...me.may, settings: false } };
  await draw(<Rules />);
  await press("Look and try");
  expect(() => button("Save")).toThrow();
  expect(button("Try with the last 30 days")).toBeTruthy();
});

it("an investigation is closed with a note", async () => {
  await draw(<Signals open cursor="" />);
  await press("Look");
  expect(page.textContent).toContain("900");
  await type(page.querySelector("textarea")!, "A family with one connection.");
  await press("Finish the investigation");
  expect(asked.find((a) => a.what === "POST /rule-runs/run_1/close")!.body).toEqual({ note: "A family with one connection." });
});

it("a person can request a verification and is taken to the case", async () => {
  answers["POST /verification-cases"] = () => Response.json({ case_id: "case_7" });
  await draw(<NewCase onClose={() => undefined} />);
  await type(field<HTMLInputElement>("User ID on the platform"), "player-7");
  await type(field<HTMLSelectElement>("Reason for the check"), "MANUAL_REVIEW");
  await act(async () => page.querySelector<HTMLButtonElement>("button[type=submit]")!.click());
  await settle();
  expect(asked.at(-1)!.body).toEqual({
    external_user_id: "player-7", reason_code: "MANUAL_REVIEW", workflow_id: "standard_identity_verification", language: "fa-IR", call_mode: "guided", priority: "NORMAL",
    notification_policy: { send_email: true }, external_account_policy: { redirect_after_login: true, restriction_level: "NONE" },
  });
  expect(went).toEqual(["/cases/case_7"]);
});
