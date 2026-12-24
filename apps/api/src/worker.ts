import { writeFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import { bootstrap } from "./bootstrap.js";
import { endStaleCalls } from "./services/calls.js";
import { cleanUp, deleteExpiredEvidence, deliverWebhooks, expireCases, processCases, queueReminders, sendNotifications } from "./services/worker.js";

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
let lastSlow = 0;
while (running) {
  await attempt("process", () => processCases(app));
  await attempt("mail", () => sendNotifications(app));
  await attempt("webhooks", () => deliverWebhooks(app));
  if (Date.now() - lastSlow > 60_000) {
    lastSlow = Date.now();
    await attempt("expire", () => expireCases(app));
    await attempt("reminders", () => queueReminders(app));
    await attempt("retention", () => deleteExpiredEvidence(app));
    await attempt("cleanup", () => cleanUp(app));
    await attempt("calls", () => endStaleCalls(app));
  }
  // Read by the container health check: a worker that hangs stops touching this file.
  writeFileSync("/tmp/worker-alive", String(Date.now()));
  await sleep(2000);
}
await app.db.$disconnect();
