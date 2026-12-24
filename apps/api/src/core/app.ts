import type { Logger } from "pino";
import { Prisma, type PrismaClient, type Tenant } from "../gen/client.js";
import type { Config } from "./config.js";
import { TenantCipher } from "./crypto.js";
import type { Engines, SpeechToText } from "../adapters/engines.js";
import type { Mailer } from "../adapters/mailer.js";
import type { CallRooms } from "../adapters/rooms.js";
import type { ObjectStorage } from "../adapters/storage.js";
import type { Writer } from "../adapters/writer.js";
import type { WebhookSender } from "../adapters/webhookSender.js";

export type Tx = Prisma.TransactionClient;
export { Prisma };

/** Everything the services need from outside. Tests replace the adapters, never the logic. */
export interface App {
  config: Config;
  db: PrismaClient;
  storage: ObjectStorage;
  mailer: Mailer;
  webhooks: WebhookSender;
  /** Null when no media server is configured: then nobody is offered a call. */
  rooms: CallRooms | null;
  engines: Engines;
  /** Null where a service is not set up. The platform's settings say which one listens to declarations. */
  speech: { own: SpeechToText | null; elevenLabs: ((keepNothing: boolean) => SpeechToText) | null };
  /** Null: reports hold findings only. */
  writer: Writer | null;
  log: Logger;
  now: () => Date;
}

export class ApiError extends Error {
  constructor(readonly status: number, readonly code: string, message: string, readonly details: object[] = []) {
    super(message);
  }
}
export const notFound = (): ApiError => new ApiError(404, "NOT_FOUND", "Not found.");

const TX = { timeout: 15_000, maxWait: 5_000 };

/** The one way to touch tenant data: the database itself hides every other tenant for this transaction. */
export function forTenant<T>(app: App, tenantId: string, work: (tx: Tx) => Promise<T>): Promise<T> {
  return app.db.$transaction(async (tx) => {
    await tx.$executeRaw`select set_config('app.tenant_id', ${tenantId}, true), set_config('app.scope', '', true)`;
    return work(tx);
  }, TX);
}

/** Only for finding which tenant a credential or a queued job belongs to, and for the operator's command line. */
export function asPlatform<T>(app: Pick<App, "db">, work: (tx: Tx) => Promise<T>): Promise<T> {
  return app.db.$transaction(async (tx) => {
    await tx.$executeRaw`select set_config('app.tenant_id', '', true), set_config('app.scope', 'platform', true)`;
    return work(tx);
  }, TX);
}

export function cipherFor(app: Pick<App, "config">, tenant: Pick<Tenant, "id" | "dataKeyWrapped">): TenantCipher {
  return TenantCipher.unwrap(app.config.masterKey, tenant.id, tenant.dataKeyWrapped);
}

/** Public form of an id, `case_` + 32 hex digits. */
export const publicId = (prefix: string, id: string): string => `${prefix}_${id.replaceAll("-", "")}`;

export function readId(prefix: string, value: string): string {
  const m = new RegExp(`^${prefix}_([0-9a-f]{8})([0-9a-f]{4})([0-9a-f]{4})([0-9a-f]{4})([0-9a-f]{12})$`).exec(value);
  if (!m) throw notFound();
  return m.slice(1).join("-");
}
