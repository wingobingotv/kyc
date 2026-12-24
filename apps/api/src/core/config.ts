import { createPrivateKey, type KeyObject } from "node:crypto";
import Joi from "joi";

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
  smtpUrl: string | null;
  mailFrom: string;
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
  SMTP_URL: Joi.string().uri({ scheme: ["smtp", "smtps"] }).allow("").optional(),
  MAIL_FROM: Joi.string().default("WingoBingo KYC <no-reply@kyc.wingobingo.tv>"),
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
    smtpUrl: value.SMTP_URL || null,
    mailFrom: value.MAIL_FROM,
  };
}
