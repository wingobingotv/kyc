// @vitest-environment happy-dom
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { readFilter, toQuery } from "../src/components/caseFilter";
import { Handling, type HandlingState } from "../src/components/Handling";
import { Overview, type Numbers } from "../src/components/Overview";
import { Providers } from "../src/components/Providers";
import { Queue } from "../src/components/Queue";
import type { CaseSummary, Me } from "../src/types";

let me: Me;
const went: string[] = [];
vi.mock("../src/components/Shell", () => ({ useMe: () => me, usePageTitle: () => undefined }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: (to: string) => went.push(to), replace: (to: string) => went.push(to) }) }));

let root: Root;
let page: HTMLElement;
let asked: { what: string; body: unknown }[];
let answers: Record<string, () => Response>;
const c: CaseSummary = { case_id: "case_1", case_version: 3, status: "UNDER_REVIEW", external_user_id: "u-1", reason_code: "MANUAL_REVIEW", priority: "NORMAL", created_at: "2026-12-01T10:00:00.000Z", due_at: null, steps: [] };
const free: HandlingState = { assigned_to: null, escalated: null };
const escalated: HandlingState = { assigned_to: null, escalated: { at: "2026-12-01T10:00:00.000Z", by: "Ada", reason_code: "UNSURE_PERSON" } };
const options = { reviewers: [{ id: "adm_1", name: "Ada", role: "REVIEWER" }, { id: "adm_2", name: "Bo", role: "SENIOR_REVIEWER" }], workflows: [], reasons: ["MANUAL_REVIEW"], countries: ["IR"] };
const numbers: Numbers = {
  total: 8, by_status: { UNDER_REVIEW: 2 }, active_sessions: 1, escalated: 1, help_waiting: 0, submitted: 6, median_seconds_to_submit: 5400, median_seconds_to_decide: null,
  calls: { chat: 4, voice: 1, video: 2, seconds: 600, face_seconds: 300, failed: 0 }, recordings: { complete: 3, partial: 0, failed: 1 },
};

const settle = (): Promise<void> => act(async () => { await new Promise((done) => setTimeout(done)); });
const draw = async (what: ReactNode): Promise<void> => {
  await act(async () => root.render(<Providers origin="https://api.test" language="en" chosen theme="">{what}</Providers>));
  await settle();
};
const buttons = (): string[] => [...page.querySelectorAll("button")].map((b) => b.textContent);
const press = async (text: string, last = false): Promise<void> => {
  const found = [...page.querySelectorAll("button")].filter((b) => b.textContent === text).at(last ? -1 : 0);
  if (!found) throw new Error(`No button "${text}" in: ${page.textContent}`);
  await act(async () => found.click());
  await settle();
};
const choose = (el: HTMLSelectElement, value: string): Promise<void> => act(async () => {
  el.value = value;
  el.dispatchEvent(new Event("change", { bubbles: true }));
});

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  me = { name: "A", role: "REVIEWER", platform: "Example", may: { decide: true, read: true, openEvidence: true, operate: false, audit: false, settings: false } };
  asked = [];
  went.length = 0;
  answers = { "GET /admin/case-filters": () => Response.json(options), "GET /admin/cases/case_1/handling": () => Response.json(free) };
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

it("asks for whole days of the reader, and passes on only filters that exist", () => {
  expect(readFilter({ status: "APPROVED", evil: "1", reason: ["a", "b"], country: "IR" })).toEqual({ status: "APPROVED", country: "IR" });
  const q = toQuery({ status: "ALL", from: "2026-12-01", to: "2026-12-01", country: "IR" });
  expect(q).toEqual({ country: "IR", from: new Date(2026, 11, 1).toISOString(), to: new Date(2026, 11, 2).toISOString() });
  expect(toQuery({ from: "nonsense" })).toEqual({});
});

it("a reviewer takes a case and escalates it with a reason, and cannot give it to someone else", async () => {
  await draw(<Handling c={c} onDone={() => undefined} />);
  expect(buttons()).toEqual(["Take this case", "Escalate"]);
  await press("Take this case");
  expect(asked.find((a) => a.what.endsWith("/assign"))!.body).toEqual({ admin_id: "me" });
  await press("Escalate");
  await choose(page.querySelector("select")!, "UNSURE_PERSON");
  await press("Escalate", true);
  expect(asked.find((a) => a.what.endsWith("/escalate"))!.body).toEqual({ reason_code: "UNSURE_PERSON" });
});

it("an escalated case can only be given to senior reviewers", async () => {
  answers["GET /admin/cases/case_1/handling"] = () => Response.json(escalated);
  await draw(<Handling c={c} onDone={() => undefined} />);
  expect(page.textContent).toContain("Only a senior reviewer can decide.");
  expect(buttons()).toEqual([]);
  me = { ...me, role: "SENIOR_REVIEWER", may: { ...me.may, operate: true } };
  await draw(<Handling key="senior" c={c} onDone={() => undefined} />);
  await press("Choose a reviewer");
  expect([...page.querySelectorAll("option")].map((o) => o.textContent)).toEqual(["Nobody", "Bo (Senior reviewer)"]);
});

it("the numbers lead to the cases they count, with the same filters", async () => {
  answers["GET /admin/overview?country=IR"] = () => Response.json(numbers);
  await draw(<Overview filter={{ country: "IR" }} />);
  // Without the invisible marks that keep a number's own direction.
  const text = page.textContent.replace(/[\u2068\u2069]/g, "");
  expect(text).toContain("Finished by the user75%6 of 8");
  expect(text).toContain("Until the user is finished90 min");
  const link = [...page.querySelectorAll("dt")].find((d) => d.textContent === "Under review")!.parentElement!.querySelector("a")!;
  expect(link.getAttribute("href")).toBe("/?country=IR&status=UNDER_REVIEW");
});

it("the list keeps its filters in the address", async () => {
  answers["GET /admin/cases?limit=50&priority=HIGH&status=UNDER_REVIEW"] = () => Response.json({ items: [], next_cursor: "case_9" });
  await draw(<Queue filter={{ status: "UNDER_REVIEW", priority: "HIGH" }} cursor="" />);
  expect([...page.querySelectorAll("a")].at(-1)!.getAttribute("href")).toBe("/?status=UNDER_REVIEW&priority=HIGH&cursor=case_9");
  await choose(page.querySelector("select")!, "");
  expect(went.at(-1)).toBe("/?status=ALL&priority=HIGH");
});
