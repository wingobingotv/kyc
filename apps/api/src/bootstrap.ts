import { PrismaPg } from "@prisma/adapter-pg";
import pino from "pino";
import { elevenLabs, notConfigured, ownEngine } from "./adapters/engines.js";
import { smtpMailer } from "./adapters/mailer.js";
import { liveKitRooms } from "./adapters/rooms.js";
import { S3Storage } from "./adapters/storage.js";
import { httpsSender } from "./adapters/webhookSender.js";
import { openAiWriter } from "./adapters/writer.js";
import type { App } from "./core/app.js";
import { loadConfig } from "./core/config.js";
import { PrismaClient } from "./gen/client.js";

export function bootstrap(name: string): App {
  const config = loadConfig(process.env);
  const own = config.engine && ownEngine(config.engine.url, config.engine.token);
  return {
    config,
    db: new PrismaClient({ adapter: new PrismaPg({ connectionString: config.databaseUrl }) }),
    storage: new S3Storage(config.s3!),
    mailer: smtpMailer(config.smtpUrl, config.mailFrom),
    webhooks: httpsSender,
    rooms: config.liveKit ? liveKitRooms(config.liveKit) : null,
    engines: own?.engines ?? notConfigured,
    speech: { own: own?.speech ?? null, elevenLabs: config.elevenLabsKey ? (keepNothing) => elevenLabs(config.elevenLabsKey!, keepNothing) : null },
    writer: config.writer && openAiWriter(config.writer),
    log: pino({ name }),
    now: () => new Date(),
  };
}
