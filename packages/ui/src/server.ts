import { randomBytes } from "node:crypto";
import { cookies, headers } from "next/headers";
import { NextResponse, type NextRequest } from "next/server";
import { isLanguage, type Language } from "./language";

export type Theme = "light" | "dark" | "";

/** Language and theme as the page is first drawn, so that nothing flips after loading. */
export async function preferences(): Promise<{ language: Language; chosen: boolean; theme: Theme }> {
  const jar = await cookies();
  const saved = jar.get("kyc_lang")?.value;
  const theme = jar.get("kyc_theme")?.value;
  const accepted = ((await headers()).get("accept-language") ?? "").split(",").map((l) => l.trim().slice(0, 2).toLowerCase()).find(isLanguage);
  return { language: isLanguage(saved) ? saved : (accepted ?? "en"), chosen: isLanguage(saved), theme: theme === "light" || theme === "dark" ? theme : "" };
}

export function apiOrigin(): string {
  const value = process.env.API_ORIGIN;
  if (!value) throw new Error("API_ORIGIN is required");
  return new URL(value).origin;
}

/** The media server for calls, or nothing when calls are switched off. */
export function callHost(): string | null {
  const value = process.env.LIVEKIT_PUBLIC_URL;
  return value ? new URL(value).host : null;
}

/** A new nonce for every page, and only our own API may be called. With calls, also the media server. `player`: recordings are played from our API. */
export function securityHeaders(request: NextRequest, options: { camera: boolean; microphone?: boolean; calls?: string | null; player?: boolean }): NextResponse {
  const nonce = randomBytes(18).toString("base64");
  const policy = [
    "default-src 'none'", `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'`, "style-src 'self' 'unsafe-inline'", "img-src 'self' blob: data:", "font-src 'self'", `media-src 'self' blob:${options.player ? ` ${apiOrigin()}` : ""}`,
    `connect-src 'self' ${apiOrigin()}${options.calls ? ` wss://${options.calls} https://${options.calls}` : ""}`, "base-uri 'none'", "form-action 'none'", "frame-ancestors 'none'",
  ].join("; ");
  const inner = new Headers(request.headers);
  inner.set("x-nonce", nonce);
  inner.set("content-security-policy", policy);
  const response = NextResponse.next({ request: { headers: inner } });
  response.headers.set("content-security-policy", policy);
  response.headers.set("permissions-policy", `camera=(${options.camera ? "self" : ""}), microphone=(${options.microphone ? "self" : ""}), geolocation=(), payment=(), usb=()`);
  response.headers.set("referrer-policy", "no-referrer");
  response.headers.set("x-content-type-options", "nosniff");
  response.headers.set("cross-origin-opener-policy", "same-origin");
  response.headers.set("strict-transport-security", "max-age=31536000; includeSubDomains");
  response.headers.set("cache-control", "no-store");
  return response;
}
