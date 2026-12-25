export interface Mail {
  to: string;
  subject: string;
  text: string;
  html: string;
}

export interface Mailer {
  /** False without a key, so a message is recorded as not sent instead of sent. */
  readonly configured: boolean;
  send(mail: Mail): Promise<void>;
}

export interface BrevoConfig { key: string; from: { name: string; email: string }; replyTo: string | null }

export const BREVO = "https://api.brevo.com/v3";
const failure = (code: string): Error => Object.assign(new Error(code), { code });

/** Brevo's HTTP API, as in the Admin API's `utils/emailService.ts`. Errors carry a code only: Brevo's own text can repeat an address. */
export function brevoMailer(c: BrevoConfig | null, send: typeof fetch = fetch): Mailer {
  if (!c) return { configured: false, send: async () => { throw failure("MAIL_NOT_CONFIGURED"); } };
  return {
    configured: true,
    send: async ({ to, subject, text, html }) => {
      const res = await send(`${BREVO}/smtp/email`, {
        method: "POST", redirect: "error", signal: AbortSignal.timeout(30_000),
        headers: { "api-key": c.key, "content-type": "application/json", accept: "application/json" },
        body: JSON.stringify({ sender: c.from, to: [{ email: to }], subject, htmlContent: html, textContent: text, ...(c.replyTo ? { replyTo: { email: c.replyTo } } : {}) }),
      }).catch(() => { throw failure("BREVO_NOT_REACHED"); });
      if (!res.ok) {
        await res.body?.cancel();
        throw failure(`BREVO_${res.status}`);
      }
      const { messageId } = await res.json().catch(() => ({})) as { messageId?: string };
      if (!messageId) throw failure("BREVO_NO_MESSAGE_ID");
    },
  };
}
