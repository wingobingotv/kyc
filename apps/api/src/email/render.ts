import { readFileSync } from "node:fs";
import type { Mail } from "../adapters/mailer.js";

export type MailKind = "INVITATION" | "REMINDER" | "RESUBMISSION" | "APPROVED" | "REJECTED";
interface Message { subject: string; title: string; body: string; button: string }
type Copy = Record<MailKind, Message> & { deadline: string; safety: string };

const LANGUAGES = ["en", "fa", "ar", "fr"] as const;
type Language = (typeof LANGUAGES)[number];
const copy = Object.fromEntries(
  LANGUAGES.map((l) => [l, JSON.parse(readFileSync(new URL(`./copy/${l}.json`, import.meta.url), "utf8")) as Copy]),
) as Record<Language, Copy>;

export const mailLanguage = (tag: string): Language => LANGUAGES.find((l) => l === tag.split("-")[0]) ?? "en";
const escape = (s: string): string => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

export function renderMail(kind: MailKind, language: string, to: string, values: { platform: string; link: string; dueAt: Date | null }): Mail {
  const lang = mailLanguage(language);
  const date = values.dueAt?.toLocaleDateString(lang === "fa" ? "fa-IR" : lang, { dateStyle: "long", timeZone: "UTC" }) ?? "";
  const fill = (s: string): string => s.replaceAll("{{platform}}", values.platform).replaceAll("{{date}}", date);
  const c = copy[lang];
  const m = c[kind];
  const toDo = kind === "INVITATION" || kind === "REMINDER" || kind === "RESUBMISSION";
  const lines = [fill(m.body), ...(toDo && values.dueAt ? [fill(c.deadline)] : [])];
  const safety = toDo ? fill(c.safety) : "";
  const dir = lang === "fa" || lang === "ar" ? "rtl" : "ltr";
  return {
    to,
    subject: fill(m.subject),
    text: [fill(m.title), ...lines, `${fill(m.button)}: ${values.link}`, safety].filter(Boolean).join("\n\n"),
    html: `<!doctype html><html lang="${lang}" dir="${dir}"><body style="margin:0;background:#eef2f7;padding:24px;font-family:Tahoma,Arial,sans-serif">
<div style="max-width:520px;margin:auto;background:#fff;border-radius:16px;padding:28px;color:#0f1c30;line-height:1.7">
<p style="margin:0 0 16px;font-weight:bold">${escape(values.platform)}</p><h1 style="font-size:21px;margin:0 0 12px">${escape(fill(m.title))}</h1>
${lines.map((l) => `<p style="margin:0 0 12px">${escape(l)}</p>`).join("")}
<p style="margin:22px 0"><a href="${escape(values.link)}" style="background:#0f766e;color:#fff;text-decoration:none;padding:13px 22px;border-radius:12px;display:inline-block;font-weight:bold">${escape(fill(m.button))}</a></p>
${safety ? `<p style="margin:0;color:#4b5d74;font-size:13px">${escape(safety)}</p>` : ""}</div></body></html>`,
  };
}
