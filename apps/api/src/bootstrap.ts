import { PrismaPg } from "@prisma/adapter-pg";
import pino from "pino";
import { notConfigured } from "./adapters/engines.js";
import { smtpMailer } from "./adapters/mailer.js";
import { liveKitRooms } from "./adapters/rooms.js";
import { S3Storage } from "./adapters/storage.js";
import { httpsSender } from "./adapters/webhookSender.js";
import type { App } from "./core/app.js";
import { loadConfig } from "./core/config.js";
import { PrismaClient } from "./gen/client.js";

export function bootstrap(name: string): App {
  const config = loadConfig(process.env);
  return {
    config,
    db: new PrismaClient({ adapter: new PrismaPg({ connectionString: config.databaseUrl }) }),
    storage: new S3Storage(config.s3!),
    mailer: smtpMailer(config.smtpUrl, config.mailFrom),
    webhooks: httpsSender,
    rooms: config.liveKit ? liveKitRooms(config.liveKit) : null,
    faceMatch: notConfigured,
    passiveLiveness: notConfigured,
    log: pino({ name }),
    now: () => new Date(),
  };
}
