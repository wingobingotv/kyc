import http from "node:http";
import https from "node:https";

/** A language model that writes sentences for a report. Any server with OpenAI's interface: our own, or another company's. */
export interface Writer {
  model: string;
  /** Whose price list counts, when it is not our own. */
  provider: "openai" | "google";
  /** Not our own server. Then it gets coded findings only, never a word of a conversation, and only when the platform allows it. */
  outside: boolean;
  /** Only our own service: whether it can start now. After a deploy it first downloads and loads its model. */
  ready?: () => Promise<boolean>;
  write(prompt: { system: string; user: string }, schema: object): Promise<{ answer: unknown; used: { input: number; output: number } }>;
}

export interface WriterConfig { url: string; key: string | null; model: string; outside: boolean; health?: string }

/** Without a graphics card, reading a long conversation can take many minutes. */
export const WRITER_TIMEOUT_MS = 30 * 60_000;

/** Node's fetch gives up when an answer does not begin within five minutes, whatever the signal says. This one waits as long as the signal. */
export const patientFetch = (async (url: string, init: { method: string; headers: Record<string, string>; body: string; signal: AbortSignal }): Promise<Response> => {
  const res = await new Promise<http.IncomingMessage>((resolve, reject) => {
    const { method, headers, signal } = init;
    (url.startsWith("https:") ? https : http).request(url, { method, headers, signal, agent: false }, resolve).on("error", reject).end(init.body);
  });
  const parts: Buffer[] = [];
  for await (const part of res) parts.push(part as Buffer);
  return new Response(parts.length ? Buffer.concat(parts) : null, { status: res.statusCode! });
}) as unknown as typeof fetch;

export function openAiWriter(c: WriterConfig, send: typeof fetch = patientFetch): Writer {
  const { health } = c;
  return {
    model: c.model, outside: c.outside, provider: new URL(c.url).hostname.endsWith(".googleapis.com") ? "google" : "openai",
    ...(health ? { ready: () => fetch(health, { signal: AbortSignal.timeout(5000) }).then(async (res) => { await res.body?.cancel(); return res.ok; }, () => false) } : {}),
    write: async ({ system, user }, schema) => {
      const res = await send(`${c.url}/chat/completions`, {
        method: "POST", redirect: "error", signal: AbortSignal.timeout(WRITER_TIMEOUT_MS),
        headers: { "content-type": "application/json", ...(c.key ? { authorization: `Bearer ${c.key}` } : {}) },
        body: JSON.stringify({ model: c.model, temperature: 0, max_tokens: 2000, messages: [{ role: "system", content: system }, { role: "user", content: user }], response_format: { type: "json_schema", json_schema: { name: "report", strict: true, schema } } }),
      });
      if (!res.ok) {
        await res.body?.cancel();
        throw Object.assign(new Error(`The writer answered ${res.status}`), { code: `WRITER_${res.status}` });
      }
      const body = await res.json() as { choices?: { message?: { content?: string } }[]; usage?: { prompt_tokens?: number; completion_tokens?: number } };
      let answer: unknown;
      try {
        answer = JSON.parse(body.choices?.[0]?.message?.content ?? "");
      } catch {
        // Without the text itself: it can hold what somebody said.
        throw Object.assign(new Error("Not JSON"), { code: "WRITER_ANSWER" });
      }
      return { answer, used: { input: body.usage?.prompt_tokens ?? 0, output: body.usage?.completion_tokens ?? 0 } };
    },
  };
}
