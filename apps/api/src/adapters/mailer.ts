import nodemailer from "nodemailer";

export interface Mail {
  to: string;
  subject: string;
  text: string;
  html: string;
}

export interface Mailer {
  /** False when no mail server is configured, so a message is recorded as not sent instead of sent. */
  readonly configured: boolean;
  send(mail: Mail): Promise<void>;
}

export function smtpMailer(url: string | null, from: string): Mailer {
  if (!url) return { configured: false, send: async () => { throw new Error("SMTP_URL is not set"); } };
  const transport = nodemailer.createTransport(url);
  return { configured: true, send: async (mail) => { await transport.sendMail({ from, ...mail }); } };
}
