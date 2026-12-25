import { createPrivateKey, type KeyObject } from "node:crypto";
import Joi from "joi";
import type { BrevoConfig } from "../adapters/mailer.js";
import type { WriterConfig } from "../adapters/writer.js";

export interface Config {
  production: boolean;
  host: string;
  port: number;
  databaseUrl: string;
  masterKey: Buffer;
  signingKeyId: string;
  signingKey: KeyObject;
  apiOrigin: string;
  webOrigin: string;
  adminOrigin: string;
  s3: { endpoint?: string; region: string; bucket: string; accessKeyId: string; secretAccessKey: string } | null;
  liveKit: { url: string; publicUrl: string; apiKey: string; apiSecret: string } | null;
  /** Whether the officer's service has a provider for its face. */
  faces: boolean;
  /** Where the recorder leaves its files for the worker. The recorder has the same folder under the same name. Null: nothing can be recorded. */
  recordingsDir: string | null;
  /** Our own service for documents, faces and speech. Null: a person does all of it. */
  engine: { url: string; token: string } | null;
  /** Used only for platforms whose administrators chose it and named the permission. */
  elevenLabsKey: string | null;
  /** Keys of the officer's services, only to ask whether they answer. The worker has them; the API does not. */
  providers: {
    google: { key: string } | null;
    openai: { key: string; url: string } | null;
    azure: { key: string; region: string } | null;
    liveAvatar: { key: string } | null;
  };
  /** Writes sentences for reports. Null: reports hold findings only. */
  writer: WriterConfig | null;
  /** Sends the e-mails. The worker has the key; the API does not. Null: no e-mail is sent. */
  brevo: BrevoConfig | null;
}

const origin = Joi.string().uri({ scheme: ["https", "http"] }).custom((value: string) => new URL(value).origin);

const schema = Joi.object({
  NODE_ENV: Joi.string().default("production"),
  HOST: Joi.string().default("0.0.0.0"),
  PORT: Joi.number().port().default(8080),
  DATABASE_URL: Joi.string().required(),
  KYC_MASTER_KEY: Joi.string().base64().length(44).required(),
  KYC_SIGNING_KEY_ID: Joi.string().pattern(/^[\w-]{1,64}$/).required(),
  KYC_SIGNING_PRIVATE_KEY: Joi.string().base64().required(),
  API_ORIGIN: origin.required(),
  WEB_ORIGIN: origin.required(),
  ADMIN_ORIGIN: origin.required(),
  S3_ENDPOINT: Joi.string().uri().allow("").optional(),
  S3_REGION: Joi.string().default("us-east-1"),
  S3_BUCKET: Joi.string().required(),
  S3_ACCESS_KEY_ID: Joi.string().required(),
  S3_SECRET_ACCESS_KEY: Joi.string().required(),
  // Calls need all of these. With LIVEKIT_PUBLIC_URL empty there are no calls.
  LIVEKIT_PUBLIC_URL: Joi.string().uri({ scheme: ["wss", "ws"] }).empty(""),
  LIVEKIT_URL: Joi.string().uri({ scheme: ["http", "https"] }).when("LIVEKIT_PUBLIC_URL", { is: Joi.exist(), then: Joi.required(), otherwise: Joi.allow("") }),
  LIVEKIT_API_KEY: Joi.string().when("LIVEKIT_PUBLIC_URL", { is: Joi.exist(), then: Joi.required(), otherwise: Joi.allow("") }),
  LIVEKIT_API_SECRET: Joi.string().min(32).when("LIVEKIT_PUBLIC_URL", { is: Joi.exist(), then: Joi.required(), otherwise: Joi.allow("") }),
  // The officer reads the provider's name and key. Here it only matters that there is one.
  OFFICER_FACE: Joi.string().allow("").default(""),
  // Set only when the recorder runs as well. See "Recording calls" in README.md.
  RECORDINGS_DIR: Joi.string().pattern(/^\/[\w/-]+$/).empty(""),
  // Both, or neither. See "Checking documents, faces and declarations" in README.md.
  ENGINE_TOKEN: Joi.string().min(32).empty(""),
  ENGINE_URL: Joi.string().uri({ scheme: ["http", "https"] }).when("ENGINE_TOKEN", { is: Joi.exist(), then: Joi.required(), otherwise: Joi.allow("") }),
  ELEVEN_API_KEY: Joi.string().empty(""),
  GOOGLE_API_KEY: Joi.string().empty(""),
  OPENAI_API_KEY: Joi.string().empty(""),
  OPENAI_BASE_URL: Joi.string().uri({ scheme: ["http", "https"] }).empty(""),
  AZURE_SPEECH_KEY: Joi.string().empty(""),
  // Part of an address, so nothing else may stand in it.
  AZURE_SPEECH_REGION: Joi.string().pattern(/^[a-z0-9]+$/).empty(""),
  LIVEAVATAR_API_KEY: Joi.string().empty(""),
  // See "Reports" in README.md. The language model that runs beside this service, by its name in infra/writer/models.
  OWN_WRITER: Joi.string().valid("off", "gemma-4-e2b", "gemma-4-e4b", "gemma-4-12b").empty("").default("off"),
  OWN_WRITER_URL: Joi.string().uri({ scheme: ["http"] }).when("OWN_WRITER", { is: "off", then: Joi.allow(""), otherwise: Joi.required() }),
  // Another server instead.
  WRITER_URL: Joi.string().uri({ scheme: ["http", "https"] }).empty(""),
  WRITER_MODEL: Joi.string().max(120).empty("").when("WRITER_URL", { is: Joi.exist(), then: Joi.required() }),
  WRITER_API_KEY: Joi.string().empty(""),
  // Nobody may forget it by accident: another company's server has to be called one.
  WRITER_OUTSIDE: Joi.boolean().empty("").when("WRITER_URL", { is: Joi.exist(), then: Joi.required() }),
  // The same names as in the Admin API. See "E-mail" in README.md.
  BREVO_API_KEY: Joi.string().trim().empty(""),
  BREVO_FROM_EMAIL: Joi.string().trim().email({ tlds: false }).empty("").default("noreply@wingobingo.tv"),
  BREVO_FROM_NAME: Joi.string().trim().max(70).empty("").default("WingoBingo KYC"),
  BREVO_REPLY_TO: Joi.string().trim().email({ tlds: false }).empty(""),
}).unknown(true);

export function loadConfig(env: NodeJS.ProcessEnv): Config {
  const { value, error } = schema.validate(env, { abortEarly: false });
  // Names only: a validation message can repeat the value, and most of these are secrets.
  if (error) throw new Error(`Invalid configuration: ${[...new Set(error.details.map((d) => d.path.join(".")))].join(", ")}`);
  const production = value.NODE_ENV === "production";
  if (production) {
    for (const name of ["API_ORIGIN", "WEB_ORIGIN", "ADMIN_ORIGIN"]) {
      if (!value[name].startsWith("https://")) throw new Error(`Invalid configuration: ${name} must be https`);
    }
    if (value.LIVEKIT_PUBLIC_URL && !value.LIVEKIT_PUBLIC_URL.startsWith("wss://")) throw new Error("Invalid configuration: LIVEKIT_PUBLIC_URL must be wss");
  }
  const signingKey = createPrivateKey(Buffer.from(value.KYC_SIGNING_PRIVATE_KEY, "base64"));
  if (signingKey.asymmetricKeyType !== "ed25519") throw new Error("Invalid configuration: KYC_SIGNING_PRIVATE_KEY must be Ed25519");
  return {
    production,
    host: value.HOST,
    port: value.PORT,
    databaseUrl: value.DATABASE_URL,
    masterKey: Buffer.from(value.KYC_MASTER_KEY, "base64"),
    signingKeyId: value.KYC_SIGNING_KEY_ID,
    signingKey,
    apiOrigin: value.API_ORIGIN,
    webOrigin: value.WEB_ORIGIN,
    adminOrigin: value.ADMIN_ORIGIN,
    s3: {
      ...(value.S3_ENDPOINT ? { endpoint: value.S3_ENDPOINT } : {}),
      region: value.S3_REGION,
      bucket: value.S3_BUCKET,
      accessKeyId: value.S3_ACCESS_KEY_ID,
      secretAccessKey: value.S3_SECRET_ACCESS_KEY,
    },
    liveKit: value.LIVEKIT_PUBLIC_URL
      ? { url: value.LIVEKIT_URL, publicUrl: value.LIVEKIT_PUBLIC_URL, apiKey: value.LIVEKIT_API_KEY, apiSecret: value.LIVEKIT_API_SECRET }
      : null,
    faces: Boolean(value.LIVEKIT_PUBLIC_URL && value.OFFICER_FACE),
    recordingsDir: (value.LIVEKIT_PUBLIC_URL && value.RECORDINGS_DIR) || null,
    engine: value.ENGINE_TOKEN ? { url: value.ENGINE_URL.replace(/\/$/, ""), token: value.ENGINE_TOKEN } : null,
    elevenLabsKey: value.ELEVEN_API_KEY ?? null,
    providers: {
      google: value.GOOGLE_API_KEY ? { key: value.GOOGLE_API_KEY } : null,
      openai: value.OPENAI_API_KEY && value.OPENAI_BASE_URL ? { key: value.OPENAI_API_KEY, url: value.OPENAI_BASE_URL.replace(/\/$/, "") } : null,
      azure: value.AZURE_SPEECH_KEY && value.AZURE_SPEECH_REGION ? { key: value.AZURE_SPEECH_KEY, region: value.AZURE_SPEECH_REGION } : null,
      liveAvatar: value.LIVEAVATAR_API_KEY ? { key: value.LIVEAVATAR_API_KEY } : null,
    },
    writer: value.WRITER_URL ? { url: value.WRITER_URL.replace(/\/$/, ""), key: value.WRITER_API_KEY ?? null, model: value.WRITER_MODEL, outside: value.WRITER_OUTSIDE }
      : value.OWN_WRITER !== "off" ? { url: `${value.OWN_WRITER_URL}/v1`, key: null, model: value.OWN_WRITER, outside: false, health: `${value.OWN_WRITER_URL}/health` } : null,
    brevo: value.BREVO_API_KEY ? { key: value.BREVO_API_KEY, from: { name: value.BREVO_FROM_NAME, email: value.BREVO_FROM_EMAIL }, replyTo: value.BREVO_REPLY_TO ?? null } : null,
  };
}
