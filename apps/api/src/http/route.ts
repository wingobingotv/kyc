import type { Request, ResponseToolkit, ResponseObject, Server } from "@hapi/hapi";
import Joi from "joi";
import { ApiError, asPlatform, forTenant, notFound, type App, type Prisma } from "../core/app.js";
import { sha256Hex } from "../core/crypto.js";
import { INBOUND, MAX_SKEW_SECONDS, readSignatureHeaders, verifySignature } from "../core/signing.js";
import type { Admin, AdminRole, Call, Session, Tenant } from "../gen/client.js";
import { findAdmin } from "../services/admins.js";
import { findOfficer } from "../services/calls.js";
import type { MediaReply } from "../services/recordings.js";
import type { Actor } from "../services/records.js";
import { findUserSession } from "../services/sessions.js";
import { limiter } from "./rateLimit.js";

export const USER_COOKIE = "__Host-kyc_session";
export const ADMIN_COOKIE = "__Host-kyc_admin";

export type Access = "platform" | "user" | "admin" | "officer" | "public";
/** Who is calling. The tenant always comes from the credential, never from the request. */
export type Caller =
  | { kind: "platform"; tenant: Tenant; actor: Actor }
  | { kind: "admin"; tenant: Tenant; actor: Actor; admin: Admin }
  | { kind: "user"; tenant: Tenant; actor: Actor; session: Session }
  | { kind: "officer"; tenant: Tenant; actor: Actor; session: Session; call: Call }
  | { kind: "public" };
export type TenantCaller = Exclude<Caller, { kind: "public" }>;

export interface Reply {
  status: number;
  body?: unknown;
  cookie?: { name: string; value: string; maxAgeMs: number };
  image?: Buffer;
  media?: MediaReply;
}
interface Context<B, Q> {
  caller: Caller;
  body: B;
  query: Q;
  params: Record<string, string>;
  raw: Buffer;
  request: Request;
}
export interface RouteSpec<B = unknown, Q = unknown> {
  method: "GET" | "POST";
  path: string;
  /** Required, so that a route cannot be open by oversight. */
  access: Access[];
  roles?: AdminRole[];
  body?: Joi.ObjectSchema;
  query?: Joi.ObjectSchema;
  /** An image upload: the body is the file itself. */
  binary?: number;
  /** A public route that signs someone in: only this application may call it, so nobody can be signed in to a stranger's case. */
  only?: "web" | "admin";
  /** An officer may still call it for a few minutes after its call has ended. */
  late?: boolean;
  handler: (ctx: Context<B, Q>) => Promise<Reply>;
}

const cookies = (request: Request): Map<string, string> =>
  new Map(String(request.headers.cookie ?? "").split(/;\s*/).filter((c) => c.includes("=")).map((c) => [c.slice(0, c.indexOf("=")), c.slice(c.indexOf("=") + 1)]));

export function setCookie(name: string, value: string, maxAgeMs: number): string {
  return `${name}=${value}; Path=/; Max-Age=${Math.floor(maxAgeMs / 1000)}; HttpOnly; Secure; SameSite=Strict`;
}

/**
 * A cookie alone is not enough to change something. The page must be ours, and it must send
 * a header that no form or image can: other sites would need a CORS permission they never get.
 */
function checkOrigin(request: Request, origin: string): void {
  if (request.method === "get") return;
  if (request.headers.origin !== origin || request.headers["x-kyc-csrf"] !== "1") throw new ApiError(403, "FORBIDDEN", "The request did not come from the application.");
}

async function identify(app: App, request: Request, access: Access[], raw: Buffer, late: boolean): Promise<Caller> {
  const jar = cookies(request);
  if (access.includes("platform") && request.headers["x-wb-signature"]) return platformCaller(app, request, raw);
  if (access.includes("admin")) {
    const token = jar.get(ADMIN_COOKIE);
    const found = token ? await findAdmin(app, token) : null;
    if (found) {
      checkOrigin(request, app.config.adminOrigin);
      return { kind: "admin", ...found, actor: { type: "admin", id: found.admin.id } };
    }
  }
  if (access.includes("user")) {
    const token = jar.get(USER_COOKIE);
    const found = token ? await findUserSession(app, token) : null;
    if (found) {
      checkOrigin(request, app.config.webOrigin);
      return { kind: "user", ...found, actor: { type: "user", id: null } };
    }
  }
  if (access.includes("officer")) {
    const token = /^Bearer ([\w-]{43})$/.exec(String(request.headers.authorization))?.[1];
    const found = token ? await findOfficer(app, token, late) : null;
    if (found) return { kind: "officer", ...found, actor: { type: "officer", id: null } };
  }
  if (access.includes("public")) return { kind: "public" };
  throw access.includes("platform") && !access.includes("admin")
    ? new ApiError(401, "SIGNATURE_INVALID", "The request is not signed.")
    : new ApiError(401, "SESSION_EXPIRED", "Sign in again.");
}

async function platformCaller(app: App, request: Request, raw: Buffer): Promise<Caller> {
  // One answer for every reason. The log has the detail.
  const refuse = (why: string): ApiError => {
    app.log.warn({ why, request_id: request.info.id }, "signature refused");
    return new ApiError(401, "SIGNATURE_INVALID", "The signature is not valid.");
  };
  const headers = readSignatureHeaders(request.headers, app.now());
  if (!headers) throw refuse("headers");
  const key = await asPlatform(app, (tx) => tx.tenantKey.findUnique({ where: { keyId: headers.keyId }, include: { tenant: true } }));
  if (!key || key.revokedAt) throw refuse("key");
  const path = request.url.pathname + request.url.search;
  if (!verifySignature(key.publicKey, headers, { context: INBOUND, method: request.method, path, body: raw })) throw refuse("signature");
  // Checked after the signature, so that nobody else can use up a nonce.
  const fresh = await asPlatform(app, (tx) => tx.nonce.createMany({
    data: [{ keyId: headers.keyId, nonce: headers.nonce, expiresAt: new Date(app.now().getTime() + 2 * MAX_SKEW_SECONDS * 1000) }], skipDuplicates: true,
  }));
  if (fresh.count !== 1) throw refuse("replay");
  return { kind: "platform", tenant: key.tenant, actor: { type: "platform", id: headers.keyId } };
}

function parse(schema: Joi.ObjectSchema | undefined, value: unknown): unknown {
  if (!schema) return value;
  const out = schema.validate(value, { abortEarly: false });
  // Field and rule only: the value itself may be personal data.
  if (out.error) throw new ApiError(400, "VALIDATION_FAILED", "The request is not valid.", out.error.details.map((d) => ({ field: d.path.join("."), rule: d.type })));
  return out.value;
}

/** The first request with a key does the work; a repeat gets the stored answer. */
async function once(app: App, tenant: Tenant, request: Request, raw: Buffer, work: () => Promise<Reply>): Promise<Reply> {
  const key = request.headers["idempotency-key"];
  if (typeof key !== "string" || !/^[\w-]{16,64}$/.test(key)) throw new ApiError(400, "VALIDATION_FAILED", "Idempotency-Key is required.", [{ field: "Idempotency-Key", rule: "any.required" }]);
  const requestHash = sha256Hex(Buffer.concat([Buffer.from(`${request.method} ${request.path}\n`), raw]));
  const id = { tenantId_key: { tenantId: tenant.id, key } };
  const mine = await forTenant(app, tenant.id, (tx) => tx.idempotencyKey.createMany({ data: [{ tenantId: tenant.id, key, requestHash, createdAt: app.now() }], skipDuplicates: true }));
  if (mine.count === 0) {
    const earlier = await forTenant(app, tenant.id, (tx) => tx.idempotencyKey.findUnique({ where: id }));
    if (earlier && earlier.requestHash !== requestHash) throw new ApiError(409, "IDEMPOTENCY_CONFLICT", "This key was used for another request.");
    if (earlier?.statusCode) return { status: earlier.statusCode, body: earlier.response };
    // No answer after a minute means that the process died half-way. Its transaction was rolled back or
    // finished as a whole, and every platform action is safe to repeat, so one caller may take the key over.
    const stale = new Date(app.now().getTime() - 60_000);
    const taken = await forTenant(app, tenant.id, (tx) => tx.idempotencyKey.updateMany({ where: { tenantId: tenant.id, key, statusCode: null, createdAt: { lte: stale } }, data: { createdAt: app.now() } }));
    if (taken.count !== 1) throw new ApiError(409, "IDEMPOTENCY_IN_PROGRESS", "The first request is still running.");
  }
  try {
    const reply = await work();
    await forTenant(app, tenant.id, (tx) => tx.idempotencyKey.update({ where: id, data: { statusCode: reply.status, response: (reply.body ?? {}) as Prisma.InputJsonValue } }));
    return reply;
  } catch (err) {
    // The action was refused or failed, so the same key may be tried again.
    await forTenant(app, tenant.id, (tx) => tx.idempotencyKey.delete({ where: id })).catch(() => undefined);
    throw err;
  }
}

/** Asks nginx to pass a file on at once. It would otherwise keep a large answer in a file of its own, unencrypted. */
const UNBUFFERED = ["x-accel-buffering", "no"] as const;
function play(h: ResponseToolkit, { stream, type, size, range }: MediaReply): ResponseObject {
  const response = h.response(stream).type(type).header("accept-ranges", "bytes").header(...UNBUFFERED).bytes(range ? range[1] - range[0] + 1 : size);
  return range ? response.code(206).header("content-range", `bytes ${range[0]}-${range[1]}/${size}`) : response;
}

export function register(app: App, server: Server, specs: RouteSpec[]): void {
  const limit = limiter(app.now);
  for (const spec of specs) {
    server.route({
      method: spec.method,
      path: `/v1${spec.path}`,
      options: spec.method === "POST" ? { payload: { parse: false, output: "data", maxBytes: spec.binary ?? 64 * 1024 } } : {},
      handler: async (request: Request, h: ResponseToolkit): Promise<ResponseObject> => {
        const raw = Buffer.isBuffer(request.payload) ? request.payload : Buffer.alloc(0);
        // The officer calls from inside our own network. nginx adds this header to everything from outside.
        if (spec.access.includes("officer") && request.headers["x-real-ip"]) throw notFound();
        // All officers share one address, inside our own network. They are limited per call below.
        if (!spec.access.includes("officer")) limit(`ip:${request.info.remoteAddress}`, 600);
        const caller = await identify(app, request, spec.access, raw, spec.late ?? false);
        if (caller.kind === "public") {
          limit(`public:${spec.path}:${request.info.remoteAddress}`, 10);
          if (spec.only) checkOrigin(request, spec.only === "web" ? app.config.webOrigin : app.config.adminOrigin);
        }
        if (caller.kind === "platform") limit(`tenant:${caller.tenant.id}`, 600);
        if (caller.kind === "officer") limit(`call:${caller.call.id}`, 120);
        if (caller.kind === "user") limit(`session:${caller.session.id}`, 120);
        if (caller.kind === "admin") {
          limit(`admin:${caller.admin.id}`, 240);
          if (spec.roles && !spec.roles.includes(caller.admin.role)) throw new ApiError(403, "FORBIDDEN", "Your role does not allow this.");
        }
        let json: unknown = {};
        if (spec.method === "POST" && !spec.binary && raw.length) {
          try {
            json = JSON.parse(raw.toString("utf8"));
          } catch {
            throw new ApiError(400, "VALIDATION_FAILED", "The body is not valid JSON.");
          }
        }
        const run = (): Promise<Reply> => spec.handler({ caller, body: parse(spec.body, json), query: parse(spec.query ?? Joi.object({}), request.query), params: request.params as Record<string, string>, raw, request });
        const reply = caller.kind === "platform" && spec.method === "POST" ? await once(app, caller.tenant, request, raw, run) : await run();
        const response = reply.media ? play(h, reply.media) : reply.image ? h.response(reply.image).type("image/jpeg").header(...UNBUFFERED) : h.response(reply.body === undefined ? undefined : (reply.body as object)).code(reply.status);
        if (reply.cookie) response.header("set-cookie", setCookie(reply.cookie.name, reply.cookie.value, reply.cookie.maxAgeMs));
        return response;
      },
    });
  }
}
