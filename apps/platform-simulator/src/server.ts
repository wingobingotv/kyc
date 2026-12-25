import { createPrivateKey } from "node:crypto";
import { createServer, type IncomingMessage } from "node:http";
import { Platform } from "./platform.ts";

/** Test tool for staging. It has no real login: never run it beside production data. */
const env = (name: string): string => {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is required`);
  return value;
};
const publicOrigin = env("SIMULATOR_ORIGIN");
const platform = new Platform({
  apiOrigin: env("KYC_API_ORIGIN"), keyId: env("PLATFORM_KEY_ID"), privateKey: createPrivateKey(Buffer.from(env("PLATFORM_PRIVATE_KEY"), "base64")), publicOrigin,
});

const escape = (s: string): string => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const read = async (request: IncomingMessage): Promise<Buffer> => {
  const parts: Buffer[] = [];
  let size = 0;
  for await (const part of request as AsyncIterable<Buffer>) {
    size += part.length;
    if (size > 65_536) throw new Error("Too large");
    parts.push(part);
  }
  return Buffer.concat(parts);
};

/** How the assistant that leads the verification starts by itself. `guided` is without the assistant; `hybrid` starts as the platform's settings say. */
const CALLS = ["guided", "chat", "voice", "video", "hybrid"] as const;
const page = (note = ""): string => `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Platform simulator</title>
<style>body{font:16px/1.5 system-ui;max-width:760px;margin:32px auto;padding:0 16px}input,button,select{font:inherit;padding:8px 12px}table{border-collapse:collapse;width:100%}td,th{border-bottom:1px solid #ddd;text-align:left;padding:8px}</style>
<h1>Platform simulator</h1><p>${escape(note)}</p>
<form method="post" action="/require"><input name="user" placeholder="user id" required pattern="[A-Za-z0-9_\\-]{1,40}"> <input name="email" type="email" placeholder="email (optional)"> <label>Assistant <select name="call">${CALLS.map((c) => `<option>${c}</option>`).join("")}</select></label> <button>Require verification</button></form>
<form method="post" action="/signal"><p><input name="user" placeholder="user id" required pattern="[A-Za-z0-9_\\-]{1,40}"> withdraws <input name="amount" type="number" min="1" value="800" required> EUR <button>Send signal</button></p></form>
<table><tr><th>User</th><th>Status</th><th>Withdrawal</th><th></th></tr>${[...platform.cases].map(([user, c]) => `<tr><td>${escape(user)}</td><td>${escape(c.status)}</td><td>${platform.mayWithdraw(user) ? "allowed" : "blocked"}</td><td><form method="post" action="/login"><input type="hidden" name="user" value="${escape(user)}"><button>Log in</button></form></td></tr>`).join("")}</table>
<form method="post" action="/reconcile"><p><button>Reconcile</button></p></form>
<h2>Events received</h2><ol>${platform.events.map((e) => `<li>${escape(e.type)} · ${escape(e.data.external_user_id)}</li>`).join("")}</ol>`;

createServer((request, response) => {
  void (async () => {
    const url = new URL(request.url ?? "/", publicOrigin);
    const html = (status: number, body: string): void => void response.writeHead(status, { "content-type": "text/html; charset=utf-8" }).end(body);
    if (request.method === "GET" && url.pathname === "/healthz") return void response.end("ok");
    if (request.method === "GET") return html(200, page());
    const raw = await read(request);
    if (url.pathname === "/webhooks/kyc") {
      const headers = Object.fromEntries(Object.entries(request.headers).map(([k, v]) => [k, Array.isArray(v) ? v[0] : v]));
      return void response.writeHead(await platform.receiveWebhook(headers, url.pathname + url.search, raw)).end();
    }
    const form = new URLSearchParams(raw.toString("utf8"));
    const user = form.get("user") ?? "";
    if (url.pathname === "/require") {
      await platform.requireVerification(user, form.get("email") || undefined, CALLS.find((c) => c === form.get("call")));
      return html(200, page(`Verification required for ${user}.`));
    }
    if (url.pathname === "/signal") {
      const done = await platform.sendSignal(user, "WITHDRAWAL_REQUESTED", { "withdrawal.amount": Number(form.get("amount")), "withdrawal.currency": "EUR" });
      return html(200, page(done.case_id ? `A rule requires verification for ${user}.` : done.investigation ? `A rule put ${user} before a person.` : `No rule acted for ${user}.`));
    }
    if (url.pathname === "/login") {
      const target = await platform.afterLogin(user);
      return target ? void response.writeHead(303, { location: target }).end() : html(200, page(`${user} is logged in. Nothing is required.`));
    }
    if (url.pathname === "/reconcile") {
      await platform.reconcile(new Date(Date.now() - 86_400_000));
      return html(200, page("Reconciled."));
    }
    html(404, page("Not found."));
  })().catch((err: unknown) => {
    process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`);
    if (!response.headersSent) response.writeHead(502, { "content-type": "text/plain" });
    response.end("The KYC service did not answer as expected.");
  });
}).listen(Number(process.env.PORT ?? 8090), "0.0.0.0");
