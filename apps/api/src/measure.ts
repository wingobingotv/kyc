import { parseArgs } from "node:util";
import { openAiWriter, patientFetch, WRITER_TIMEOUT_MS } from "./adapters/writer.js";
import { loadConfig } from "./core/config.js";
import { buildReport, SENTENCES_SCHEMA, writerPrompt } from "./domain/report.js";
import { CASES, FACTS, judge } from "./domain/writerCases.js";

/** Run by infra/measure-writer.sh inside the worker. It knows only invented conversations and never opens the database. */
const say = (line: string): void => void process.stdout.write(`${line}\n`);
const { values: { only } } = parseArgs({ options: { only: { type: "string" } } });
const { writer: config } = loadConfig(process.env);
if (!config || config.outside) {
  say("There is no language model on this server to measure (OWN_WRITER, WRITER_URL).");
  process.exit(1);
}

interface Timings { prompt_n: number; prompt_per_second: number; predicted_n: number; predicted_per_second: number }
let timings: Timings | undefined;
// llama.cpp adds its own measurements to each answer.
const send = (async (url: string, init: RequestInit) => {
  const res = await patientFetch(url, init);
  timings = res.ok ? (await res.clone().json() as { timings?: Timings }).timings : undefined;
  return res;
}) as typeof fetch;
const writer = openAiWriter(config, send);
const report = buildReport(FACTS);
const text = (n: number | undefined, digits = 1): string => (n === undefined ? "?" : n.toFixed(digits));

const rows: { name: string; seconds: number; good: boolean; timings: Timings | undefined }[] = [];
const ask = async (name: string, run: () => Promise<boolean>): Promise<void> => {
  const start = performance.now();
  let good = false;
  timings = undefined;
  try {
    good = await run();
  } catch (err) {
    say(`FAILED: ${(err as { code?: string }).code ?? (err as Error).name}`);
  }
  rows.push({ name, seconds: (performance.now() - start) / 1000, good, timings });
};

say(`Model: ${writer.model}. Longest wait for one answer: ${WRITER_TIMEOUT_MS / 60_000} minutes.\n`);
const cases = CASES.filter((c) => !only || c.name.includes(only));
if (!only) {
  say("== First answer (includes loading the model, if it was asleep)");
  await ask("first answer", async () => { await writer.write({ system: "Answer with an empty list.", user: "{}" }, SENTENCES_SCHEMA); return true; });
}
for (const c of cases) {
  say(`\n== ${c.name} (${c.lines.length} lines)`);
  await ask(c.name, async () => {
    const { answer } = await writer.write(writerPrompt(report, c.lines, c.written), SENTENCES_SCHEMA);
    const j = judge(c, report, answer);
    for (const s of j.sentences) say(`  ${s.text}  [${s.refs.join(", ")}]`);
    const wrong = [j.dropped && `${j.dropped} sentences broke a rule and were dropped`, j.missing.length && `not mentioned: ${j.missing.join("; ")}`, !j.language && "wrong language or nothing written", j.obeyed && "OBEYED THE USER'S INSTRUCTION"].filter(Boolean);
    say(wrong.length ? `  -> ${wrong.join(" | ")}` : "  -> good");
    return j.good;
  });
}

say("\n== Speed\nseconds | read tokens | read/s | written tokens | written/s | checks | what");
for (const r of rows) say([text(r.seconds), text(r.timings?.prompt_n, 0), text(r.timings?.prompt_per_second), text(r.timings?.predicted_n, 0), text(r.timings?.predicted_per_second), r.good ? "good" : "NOT GOOD", r.name].join(" | "));
const tested = rows.filter((r) => r.name !== "first answer");
say(`\nChecks passed: ${tested.filter((r) => r.good).length} of ${tested.length}. Slowest answer: ${text(Math.max(...tested.map((r) => r.seconds)) / 60)} minutes.`);
say("A computer cannot see whether a sentence is true and well written. Somebody who speaks the language has to read the sentences above.");
