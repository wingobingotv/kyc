import { CreateBucketCommand, HeadBucketCommand, S3Client } from "@aws-sdk/client-s3";
import pg from "pg";

/** Runs after the migrations on every deploy. Doing it twice changes nothing. */
const env = (name: string): string => {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is required`);
  return value;
};
const say = (line: string): boolean => process.stdout.write(`[setup] ${line}\n`);

// The migration creates the restricted role without a login. The password belongs to this server, so it is set here.
const db = new pg.Client({ connectionString: env("MIGRATE_DATABASE_URL") });
await db.connect();
try {
  const { rows } = await db.query<{ sql: string }>("select format('alter role kyc_app login password %L', $1::text) as sql", [env("KYC_APP_PASSWORD")]);
  await db.query(rows[0]!.sql);
  say("database role ready");
} finally {
  await db.end();
}

const Bucket = env("S3_BUCKET");
const s3 = new S3Client({
  region: process.env.S3_REGION || "us-east-1",
  credentials: { accessKeyId: env("S3_ACCESS_KEY_ID"), secretAccessKey: env("S3_SECRET_ACCESS_KEY") },
  ...(process.env.S3_ENDPOINT ? { endpoint: process.env.S3_ENDPOINT, forcePathStyle: true } : {}),
});
try {
  await s3.send(new HeadBucketCommand({ Bucket }));
} catch (err) {
  // Only "it is not there" leads to a new bucket. A refused key or a dead server is an error.
  if ((err as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode !== 404) throw err;
  await s3.send(new CreateBucketCommand({ Bucket }));
}
say("storage ready");
