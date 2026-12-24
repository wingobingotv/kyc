import { writeFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import { bootstrap } from "./bootstrap.js";
import { endStaleCalls, followRecordings } from "./services/calls.js";
import { watchBudgets } from "./services/costs.js";
import { checkProviders } from "./services/providers.js";
import { deleteExpiredRecordings, saveRecordings, sweepPlainFiles } from "./services/recordings.js";
import { checkDeclarations, cleanUp, deleteExpiredEvidence, deliverWebhooks, expireCases, makeReports, processCases, queueReminders, sendNotifications, writeReportTexts } from "./services/worker.js";

const app = bootstrap("kyc-worker");
let running = true;
for (const signal of ["SIGTERM", "SIGINT"] as const) process.once(signal, () => { running = false; });

/** One failing task must not stop the others. */
async function attempt(name: string, task: () => Promise<unknown>): Promise<void> {
  try {
    await task();
  } catch (err) {
    app.log.error({ task: name, error: err instanceof Error ? err.name : "Error", stack: err instanceof Error ? err.stack : undefined }, "task failed");
  }
}

app.log.info("started");
/** Beside the main loop: storing an hour of video or listening to a declaration takes a while, and no mail, webhook or running call may wait for it. */
async function beside(name: string, task: () => Promise<unknown>): Promise<void> {
  while (running) {
    await attempt(name, task);
    await sleep(2000);
  }
}
const others = [beside("declarations", () => checkDeclarations(app)), beside("recorders", () => followRecordings(app)), beside("recordings", () => saveRecordings(app)), beside("providers", () => checkProviders(app)), beside("report texts", () => writeReportTexts(app))];
let lastSlow = 0;
while (running) {
  await attempt("process", () => processCases(app));
  await attempt("reports", () => makeReports(app));
  await attempt("mail", () => sendNotifications(app));
  await attempt("webhooks", () => deliverWebhooks(app));
  if (Date.now() - lastSlow > 60_000) {
    lastSlow = Date.now();
    await attempt("expire", () => expireCases(app));
    await attempt("reminders", () => queueReminders(app));
    await attempt("retention", () => deleteExpiredEvidence(app));
    await attempt("recording retention", () => deleteExpiredRecordings(app));
    await attempt("plain recordings", () => sweepPlainFiles(app));
    await attempt("cleanup", () => cleanUp(app));
    await attempt("calls", () => endStaleCalls(app));
    await attempt("budgets", () => watchBudgets(app));
  }
  // Read by the container health check: a worker that hangs stops touching this file.
  writeFileSync("/tmp/worker-alive", String(Date.now()));
  await sleep(2000);
}
await Promise.all(others);
await app.db.$disconnect();
