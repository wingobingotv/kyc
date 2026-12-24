import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import ar from "../src/locales/ar.json";
import en from "../src/locales/en.json";
import fa from "../src/locales/fa.json";
import fr from "../src/locales/fr.json";

const source = (path: string): string => readFileSync(join(import.meta.dirname, "../../api/src", path), "utf8");
const all = (text: string, pattern: RegExp): string[] => [...new Set([...text.matchAll(pattern)].map((m) => m[1]!))];
const report = source("domain/report.ts");
const known = new Set(Object.keys(en));

describe("texts", () => {
  it("every language has the same texts with the same places to fill in", () => {
    const places = (text: string): string[] => all(text, /\{\{(\w+)\}\}/g).sort();
    for (const other of [fa, ar, fr] as Record<string, string>[]) {
      expect(Object.keys(other).sort()).toEqual(Object.keys(en).sort());
      for (const [key, text] of Object.entries(en)) expect([key, places(other[key]!)]).toEqual([key, places(text)]);
    }
  });
  it("everything a report can say has words", () => {
    const findings = [...all(report, /add\("[A-Z]+", [^\n]*?"([A-Z_]{4,})", \[/g), ...all(report, /\? "([A-Z_]+)" : (?:heard|"[A-Z_]+")/g), ...all(report, /next\((?:[^,"]*)"([A-Z_]+)"/g), ...all(report, /: "([A-Z_]+)",? ?(?:x\)|DECLARATION)/g), "HEARD", "NOT_HEARD", "NOT_LISTENED", "RECORDING", "RECORDING_DELETED", "HELP_ANSWERED", "HELP_WAITING", "LOOK_AT_DOCUMENT", "LOOK_AT_MOVEMENTS", "COMPARE_FACES", "WATCH_DECLARATION", "ANSWER_HELP"].filter((f) => !["UNCERTAIN", "ENGINE", "PRIVATE_CONCERN"].includes(f));
    expect(findings.length).toBeGreaterThan(25);
    expect(findings.filter((f) => !known.has(`finding.${f}`) && !known.has(`report.section.${f}`))).toEqual([]);
    const listed = (name: string): string[] => all(new RegExp(`const ${name} = \\[([^\\]]+)\\]`).exec(report)![1]!, /"([A-Z_]+)"/g);
    expect(listed("SECTIONS").filter((s) => !known.has(`report.section.${s}`))).toEqual([]);
    expect(listed("RECOMMENDATIONS").filter((r) => !known.has(`recommendation.${r}`))).toEqual([]);
    expect([...listed("FRAUD"), ...listed("DIFFERS"), ...listed("TECHNICAL"), ...listed("MISSING")].filter((c) => !known.has(`code.${c}`))).toEqual([]);
  });
});
