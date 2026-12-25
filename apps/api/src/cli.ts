import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { bootstrap } from "./bootstrap.js";
import { asPlatform } from "./core/app.js";
import type { AdminRole } from "./gen/client.js";
import { createAdmin } from "./services/admins.js";
import { newAccess } from "./services/staff.js";
import type { CallSettingsInput } from "./services/settings.js";
import { addTenantKey, addWebhook, createTenant, revokeTenantKey, setCallSettings, setRecordingSettings } from "./services/tenants.js";

const USAGE = `
  tenant:create  --slug s --name n --login-url u --support-url u --return-origin o
  tenant:calls   --slug s [--modes guided,chat,voice,video,hybrid] [--hybrid-starts voice|video] [--fallback yes|no]
                 [--weak-network-seconds n] [--call-minutes n] [--video-minutes n]
                 [--officer-details yes|no] [--camera-guidance yes|no] [--free-order yes|no]  (shows the settings)
  tenant:recording --slug s [--mode off|audio|video] [--required yes|no] [--transcript yes|no]
                 [--quality standard|low] [--retention-days n]                         (shows the settings)
  key:add        --slug s --key-id id [--review yes|no]   (public key PEM on standard input)
                 --review yes: the key may also speak for administrators of the platform's own panel,
                 who then review cases there. Give it only to the platform's back office, never to a key that opens sessions.
  key:revoke     --key-id id
  webhook:add    --slug s --url https://...
  admin:create   --slug s --email e --name n --role REVIEWER|SENIOR_REVIEWER|COMPLIANCE|TENANT_ADMIN
`;
const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: Object.fromEntries(["slug", "name", "login-url", "support-url", "return-origin", "key-id", "review", "url", "email", "role", "modes", "hybrid-starts", "fallback", "weak-network-seconds", "call-minutes", "video-minutes", "officer-details", "camera-guidance", "free-order", "mode", "required", "transcript", "quality", "retention-days"].map((n) => [n, { type: "string" as const }])),
});
const need = (name: string): string => {
  const value = values[name];
  if (typeof value !== "string" || !value) throw new Error(`--${name} is required\n${USAGE}`);
  return value;
};
const oneOf = (name: string, yes: string, no: string): boolean => {
  if (values[name] !== yes && values[name] !== no) throw new Error(`--${name} must be ${yes} or ${no}`);
  return values[name] === yes;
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
      {
        const input: CallSettingsInput = {
          ...(values.modes ? { modes: need("modes").split(",") } : {}),
          ...(values["hybrid-starts"] ? { hybridStartsWithVideo: oneOf("hybrid-starts", "video", "voice") } : {}),
          ...(values.fallback ? { fallbackToVoice: oneOf("fallback", "yes", "no") } : {}),
          ...(values["weak-network-seconds"] ? { weakNetworkSeconds: Number(values["weak-network-seconds"]) } : {}),
          ...(values["call-minutes"] ? { callMinutes: Number(values["call-minutes"]) } : {}),
          ...(values["video-minutes"] ? { videoMinutes: Number(values["video-minutes"]) } : {}),
          ...(values["officer-details"] ? { officerKnowsDetails: oneOf("officer-details", "yes", "no") } : {}),
          ...(values["camera-guidance"] ? { cameraGuidance: oneOf("camera-guidance", "yes", "no") } : {}),
          ...(values["free-order"] ? { freeOrder: oneOf("free-order", "yes", "no") } : {}),
        };
        const s = await setCallSettings(app, need("slug"), input);
        say(`Call settings saved.\n  modes: ${s.modes.join(", ")}\n  hybrid starts with: ${s.hybridStartsWithVideo ? "video" : "voice"}\n  goes on by voice when the video fails: ${s.fallbackToVoice ? "yes" : "no"}\n  weak network after: ${s.weakNetworkSeconds} s\n  longest call: ${s.callMinutes} min, of that with video: ${s.videoMinutes} min\n  the assistant is given the document's details: ${s.officerKnowsDetails ? "yes" : "no"}\n  our engine looks at the live camera for its hints: ${s.cameraGuidance ? "yes" : "no"}\n  a later step may come first: ${s.freeOrder ? "yes" : "no"}`);
        if (!app.rooms) say("No calls yet: LIVEKIT_PUBLIC_URL is empty.");
        else if (!app.config.faces && s.modes.some((m) => m === "video" || m === "hybrid")) say("No video yet: OFFICER_FACE is empty.");
      }
      break;
    case "tenant:recording":
      {
        const s = await setRecordingSettings(app, need("slug"), {
          ...(values.mode ? { mode: need("mode") } : {}),
          ...(values.required ? { required: oneOf("required", "yes", "no") } : {}),
          ...(values.transcript ? { transcript: oneOf("transcript", "yes", "no") } : {}),
          ...(values.quality ? { quality: need("quality") } : {}),
          ...(values["retention-days"] ? { retentionDays: Number(values["retention-days"]) } : {}),
        });
        say(`Recording settings saved.\n  records: ${{ off: "nothing", audio: "both voices", video: "both voices and the officer's face" }[s.mode]}\n  no call without it: ${s.required ? "yes" : "no"}\n  transcript: ${s.transcript ? "yes" : "no"}\n  picture quality: ${s.quality}\n  deleted: ${s.retentionDays} days after the case ends`);
        if (s.mode !== "off" && !app.config.recordingsDir) say(`Nothing is recorded yet: CALL_RECORDING is empty.${s.required ? " Because recording is required, there are no calls until then." : ""}`);
      }
      break;
    case "key:add":
      await addTenantKey(app, need("slug"), need("key-id"), readFileSync(0, "utf8"), values.review === undefined ? false : oneOf("review", "yes", "no"));
      say(values.review === "yes" ? "Key added. It may speak for administrators of the platform's panel." : "Key added.");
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
      const { access, secret } = newAccess(email);
      await createAdmin(app, tenant, { email, name: need("name"), role: role as AdminRole, password: access.password }, secret);
      say(`Shown once, stored nowhere:\n  password: ${access.password}\n  authenticator: ${access.authenticator}`);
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
