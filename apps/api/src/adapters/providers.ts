import type { Config } from "../core/config.js";
import { BREVO } from "./mailer.js";

/** The outside and inside services that a platform can depend on. */
export const PROVIDERS = ["google", "openai", "azure", "elevenlabs", "liveavatar", "engine", "writer", "media", "mail"] as const;
export type Provider = (typeof PROVIDERS)[number];
export interface Offer { id: string; name: string; language?: string }
export interface Offers { models?: Offer[]; voices?: Offer[]; avatars?: Offer[] }
/** `code` says what went wrong, never with an address or a key in it. */
export interface Finding { configured: boolean; code: string | null; offers: Offers }

const TIMEOUT_MS = 10_000;
/** The languages of the service. Azure alone has several hundred voices. */
const SPOKEN = ["fa", "ar", "en", "fr"];
const MOST = 300;

type Ask = <T>(url: string, headers: Record<string, string>) => Promise<T>;
const failure = (code: string): Error => Object.assign(new Error(code), { code });

/**
 * Only questions that change nothing, cost nothing and hold nobody's data: "what can this key use?"
 * They show at the same time that the key is accepted. This runs in the worker. The API, which is open to the internet, never has these keys.
 */
export async function checkProvider(name: Provider, config: Config, send: typeof fetch = fetch): Promise<Finding> {
  const ask: Ask = async <T,>(url: string, headers: Record<string, string>) => {
    const res = await send(url, { headers, redirect: "error", signal: AbortSignal.timeout(TIMEOUT_MS) }).catch(() => { throw failure("NOT_REACHED"); });
    if (res.ok) return await res.json() as T;
    await res.body?.cancel();
    throw failure(res.status === 401 || res.status === 403 ? "KEY_REFUSED" : res.status === 429 ? "LIMIT_REACHED" : `HTTP_${res.status}`);
  };
  const work = CHECKS[name](config, ask, send);
  if (!work) return { configured: false, code: null, offers: {} };
  try {
    const offers = await work();
    return { configured: true, code: null, offers: Object.fromEntries(Object.entries(offers).map(([kind, list]) => [kind, (list as Offer[]).slice(0, MOST)])) };
  } catch (err) {
    return { configured: true, code: (err as { code?: string }).code ?? "UNEXPECTED_ANSWER", offers: {} };
  }
}

interface AzureVoice { ShortName: string; DisplayName: string; Gender: string; Locale: string; Status: string }
interface Avatars { data: { results: { id: string; name: string; status: string; is_expired: boolean }[] } }

async function alive(url: string, send: typeof fetch): Promise<Offers> {
  const res = await send(url, { signal: AbortSignal.timeout(TIMEOUT_MS) }).catch(() => { throw failure("NOT_REACHED"); });
  await res.body?.cancel();
  if (!res.ok) throw failure(`HTTP_${res.status}`);
  return {};
}

/** Null: not set up on this server. */
const CHECKS: Record<Provider, (config: Config, ask: Ask, send: typeof fetch) => (() => Promise<Offers>) | null> = {
  google: ({ providers: { google } }, ask) => google && (async () => {
    // In a header: an address ends up in logs.
    const { models } = await ask<{ models: { name: string; displayName: string; supportedGenerationMethods: string[] }[] }>("https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000", { "x-goog-api-key": google.key });
    return { models: models.filter((m) => m.supportedGenerationMethods.includes("generateContent")).map((m) => ({ id: m.name.replace("models/", ""), name: m.displayName })) };
  }),
  openai: ({ providers: { openai } }, ask) => openai && (async () => {
    const { data } = await ask<{ data: { id: string }[] }>(`${openai.url}/models`, { authorization: `Bearer ${openai.key}` });
    return { models: data.map((m) => ({ id: m.id, name: m.id })) };
  }),
  azure: ({ providers: { azure } }, ask) => azure && (async () => {
    const voices = await ask<AzureVoice[]>(`https://${azure.region}.tts.speech.microsoft.com/cognitiveservices/voices/list`, { "ocp-apim-subscription-key": azure.key });
    return { voices: voices.filter((v) => v.Status === "GA" && SPOKEN.includes(v.Locale.split("-")[0]!)).map((v) => ({ id: v.ShortName, name: `${v.DisplayName} (${v.Locale}, ${v.Gender})`, language: v.Locale.split("-")[0]! })) };
  }),
  elevenlabs: ({ elevenLabsKey }, ask) => (elevenLabsKey === null ? null : async () => {
    const key = { "xi-api-key": elevenLabsKey };
    const { voices } = await ask<{ voices: { voice_id: string; name: string }[] }>("https://api.elevenlabs.io/v2/voices?page_size=100&include_total_count=false", key);
    return { voices: voices.map((v) => ({ id: v.voice_id, name: v.name })) };
  }),
  liveavatar: ({ providers: { liveAvatar } }, ask) => liveAvatar && (async () => {
    const [own, open] = await Promise.all(["avatars", "avatars/public"].map((path) => ask<Avatars>(`https://api.liveavatar.com/v1/${path}?page_size=100`, { "x-api-key": liveAvatar.key })));
    return { avatars: [...own!.data.results, ...open!.data.results].filter((a) => a.status === "ACTIVE" && !a.is_expired).map((a) => ({ id: a.id, name: a.name })) };
  }),
  engine: ({ engine }, _ask, send) => engine && (() => alive(`${engine.url}/healthz`, send)),
  // Only the one that runs beside this service. Until its model is downloaded and loaded, it does not answer.
  writer: ({ writer }, _ask, send) => (writer?.health ? () => alive(writer.health!, send).catch(() => { throw failure("NOT_READY"); }) : null),
  media: ({ liveKit }, _ask, send) => liveKit && (() => alive(liveKit.url, send)),
  // Shows that the key and this server's address are accepted. Whether the sender is allowed and mail arrives shows only in the notifications of the cases.
  mail: ({ brevo }, ask) => brevo && (async () => {
    await ask(`${BREVO}/account`, { "api-key": brevo.key });
    return {};
  }),
};
