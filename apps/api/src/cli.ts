import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { bootstrap } from "./bootstrap.js";
import { asPlatform } from "./core/app.js";
import { base32 } from "./core/crypto.js";
import type { AdminRole } from "./gen/client.js";
import { createAdmin } from "./services/admins.js";
import { addTenantKey, addWebhook, createTenant, revokeTenantKey, setCallModes } from "./services/tenants.js";

const USAGE = `
  tenant:create  --slug s --name n --login-url u --support-url u --return-origin o
  tenant:calls   --slug s --modes guided|guided,voice
  key:add        --slug s --key-id id            (public key PEM on standard input)
  key:revoke     --key-id id
  webhook:add    --slug s --url https://...
  admin:create   --slug s --email e --name n --role REVIEWER|SENIOR_REVIEWER|COMPLIANCE|TENANT_ADMIN
`;
const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: Object.fromEntries(["slug", "name", "login-url", "support-url", "return-origin", "key-id", "url", "email", "role", "modes"].map((n) => [n, { type: "string" as const }])),
});
const need = (name: string): string => {
  const value = values[name];
  if (typeof value !== "string" || !value) throw new Error(`--${name} is required\n${USAGE}`);
  return value;
};
const say = (line: string): boolean => process.stdout.write(`${line}\n`);

const app = bootstrap("kyc-cli");
try {
  switch (positionals[0]) {
    case "tenant:create":
      await createTenant(app, { slug: need("slug"), name: need("name"), loginUrl: need("login-url"), supportUrl: need("support-url"), returnOrigins: need("return-origin").split(",") });
      say("Tenant created.");
      break;
    case "tenant:calls":
      await setCallModes(app, need("slug"), need("modes").split(","));
      say(app.rooms ? "Call modes saved." : "Call modes saved. No calls yet: LIVEKIT_PUBLIC_URL is empty.");
      break;
    case "key:add":
      await addTenantKey(app, need("slug"), need("key-id"), readFileSync(0, "utf8"));
      say("Key added.");
      break;
    case "key:revoke":
      await revokeTenantKey(app, need("key-id"));
      say("Key revoked.");
      break;
    case "webhook:add":
      await addWebhook(app, need("slug"), need("url"));
      say("Webhook added.");
      break;
    case "admin:create": {
      const role = need("role");
      if (!["REVIEWER", "SENIOR_REVIEWER", "COMPLIANCE", "TENANT_ADMIN"].includes(role)) throw new Error(USAGE);
      const slug = need("slug");
      const email = need("email");
      const tenant = await asPlatform(app, (tx) => tx.tenant.findUniqueOrThrow({ where: { slug } }));
      const password = randomBytes(15).toString("base64url");
      const secret = randomBytes(20);
      await createAdmin(app, tenant, { email, name: need("name"), role: role as AdminRole, password }, secret);
      say(`Shown once, stored nowhere:\n  password: ${password}\n  authenticator: otpauth://totp/WingoBingo%20KYC:${encodeURIComponent(email)}?secret=${base32(secret)}&issuer=WingoBingo%20KYC`);
      break;
    }
    default:
      say(USAGE);
  }
} catch (err) {
  process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`);
  process.exitCode = 1;
} finally {
  await app.db.$disconnect();
}
