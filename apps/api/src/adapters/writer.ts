/** A language model that writes sentences for a report. Any server with OpenAI's interface: our own, or another company's. */
export interface Writer {
  model: string;
  /** Whose price list counts, when it is not our own. */
  provider: "openai" | "google";
  /** Not our own server. Then it gets coded findings only, never a word of a conversation, and only when the platform allows it. */
  outside: boolean;
  write(prompt: { system: string; user: string }, schema: object): Promise<{ answer: unknown; used: { input: number; output: number } }>;
}

export interface WriterConfig { url: string; key: string | null; model: string; outside: boolean }

/** On a server without a graphics card a report can take minutes. */
const TIMEOUT_MS = 10 * 60_000;

export function openAiWriter(c: WriterConfig, send: typeof fetch = fetch): Writer {
  return {
    model: c.model, outside: c.outside, provider: new URL(c.url).hostname.endsWith(".googleapis.com") ? "google" : "openai",
    write: async ({ system, user }, schema) => {
      const res = await send(`${c.url}/chat/completions`, {
        method: "POST", redirect: "error", signal: AbortSignal.timeout(TIMEOUT_MS),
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
