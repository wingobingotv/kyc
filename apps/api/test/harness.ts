import { generateKeyPairSync, randomBytes } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import type { Server } from "@hapi/hapi";
import { Platform } from "@kyc/platform-simulator";
import { PrismaPGlite } from "pglite-prisma-adapter";
import pino from "pino";
import sharp from "sharp";
import { notConfigured } from "../src/adapters/engines.js";
import type { Mail } from "../src/adapters/mailer.js";
import type { CallRooms, FaceGuest, RecorderState, RecordingOrder } from "../src/adapters/rooms.js";
import { MemoryStorage } from "../src/adapters/storage.js";
import { asPlatform, type App } from "../src/core/app.js";
import { totp } from "../src/core/crypto.js";
import { PrismaClient, type AdminRole, type Tenant } from "../src/gen/client.js";
import { buildServer } from "../src/http/server.js";
import { createAdmin } from "../src/services/admins.js";
import { addTenantKey, addWebhook, createTenant } from "../src/services/tenants.js";
import { checkDeclarations, deliverWebhooks, processCases, sendNotifications } from "../src/services/worker.js";

export const WEB = "https://kyc.test";
export const ADMIN = "https://admin.kyc.test";
export const API = "https://api.kyc.test";
const PASSWORD = "correct horse battery staple";

/** The real migration on a real PostgreSQL engine, used as the restricted role the service has in production. */
async function database(): Promise<PGlite> {
  const pg = new PGlite();
  const dir = new URL("../prisma/migrations/", import.meta.url);
  for (const name of readdirSync(dir).filter((n) => /^\d/.test(n)).sort()) await pg.exec(readFileSync(new URL(`${name}/migration.sql`, dir), "utf8"));
  await pg.exec("set role kyc_app");
  return pg;
}

export interface Http { status: number; body: any; headers: Record<string, unknown>; raw: Buffer } // eslint-disable-line @typescript-eslint/no-explicit-any

/** A media server that only remembers which rooms are open and what the officer was told. */
export class FakeRooms implements CallRooms {
  readonly publicUrl = "wss://rtc.kyc.test";
  readonly briefs = new Map<string, string>();
  down = false;
  async open(room: string, brief: string): Promise<void> {
    if (this.down) throw new Error("down");
    this.briefs.set(room, brief);
  }
  async userToken(room: string, typed: boolean): Promise<string> {
    return `${typed ? "write" : "join"}-${room}`;
  }
  /** The rooms that were told that something has changed, in order. */
  readonly told: string[] = [];
  async tell(room: string): Promise<void> {
    if (this.down) throw new Error("down");
    this.told.push(room);
  }
  readonly faces = new Set<string>();
  async close(room: string): Promise<void> {
    this.briefs.delete(room);
    this.faces.delete(room);
  }
  async openFace(room: string): Promise<void> {
    if (this.down) throw new Error("down");
    this.faces.add(room);
  }
  async faceToken(room: string, who: FaceGuest): Promise<string> {
    return `${who}-${room}`;
  }

  /** Recorders by id. A test moves them along by hand. */
  readonly recorders = new Map<string, { room: string; order: RecordingOrder; inRoom: boolean; stopped: boolean } & RecorderState>();
  recorderDown = false;
  async record(room: string, order: RecordingOrder): Promise<string> {
    if (this.recorderDown) throw new Error("no recorder");
    const id = `EG_${this.recorders.size + 1}`;
    this.recorders.set(id, { room, order, inRoom: true, stopped: false, state: "running", startedAt: null, durationMs: 0, sizeBytes: 0 });
    return id;
  }
  async recorder(id: string): Promise<RecorderState | null> {
    return this.recorders.get(id) ?? null;
  }
  async stopRecorder(id: string): Promise<void> {
    const r = this.recorders.get(id);
    if (r) r.stopped = true;
  }
  async isRecorded(room: string): Promise<boolean | null> {
    if (!this.briefs.has(room) && !this.faces.has(room)) return null;
    return [...this.recorders.values()].some((r) => r.room === room && r.inRoom);
  }
}

export class World {
  time = new Date("2027-01-10T09:00:00Z");
  readonly storage = new MemoryStorage();
  readonly mails: Mail[] = [];
  readonly rooms = new FakeRooms();
  /** What the platform's webhook address does. Tests replace it to simulate an outage. */
  webhook: (headers: Record<string, string>, path: string, body: Buffer) => Promise<number> = async () => 200;
  app!: App;
  server!: Server;
  pg!: PGlite;

  static async start(): Promise<World> {
    const w = new World();
    w.pg = await database();
    w.app = {
      config: {
        production: false, host: "127.0.0.1", port: 0, databaseUrl: "", masterKey: randomBytes(32), signingKeyId: "kyc-1", signingKey: generateKeyPairSync("ed25519").privateKey,
        apiOrigin: API, webOrigin: WEB, adminOrigin: ADMIN, s3: null, liveKit: null, faces: true, recordingsDir: null, writer: null, brevo: null, engine: null, elevenLabsKey: null, providers: { google: null, openai: null, azure: null, liveAvatar: null },
      },
      db: new PrismaClient({ adapter: new PrismaPGlite(w.pg) }),
      storage: w.storage,
      mailer: { configured: true, send: async (mail) => void w.mails.push(mail) },
      webhooks: { send: (url, headers, body) => w.webhook(headers, new URL(url).pathname, body) },
      rooms: w.rooms,
      engines: notConfigured,
      speech: { own: null, elevenLabs: null },
      writer: null,
      log: pino({ level: "silent" }),
      now: () => w.time,
    };
    w.server = await buildServer(w.app);
    return w;
  }
  async stop(): Promise<void> {
    await this.app.db.$disconnect();
    await this.pg.close();
  }
  advance(ms: number): void {
    this.time = new Date(this.time.getTime() + ms);
  }

  async tenant(slug: string): Promise<{ tenant: Tenant; platform: Platform }> {
    const { privateKey, publicKey } = generateKeyPairSync("ed25519");
    const tenant = await createTenant(this.app, { slug, name: `Platform ${slug}`, loginUrl: `https://${slug}.test/login`, supportUrl: `https://${slug}.test/support`, returnOrigins: [`https://${slug}.test`] });
    await addTenantKey(this.app, slug, `${slug}-1`, publicKey.export({ type: "spki", format: "pem" }) as string);
    await addWebhook(this.app, slug, `https://${slug}.test/webhooks/kyc`);
    const platform = new Platform({ apiOrigin: API, keyId: `${slug}-1`, privateKey, publicOrigin: `https://${slug}.test`, fetch: this.fetch, now: () => this.time });
    return { tenant, platform };
  }

  /** The simulator speaks HTTP; this hands its requests to the server without a network. */
  readonly fetch: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    const res = await this.server.inject({ method: init?.method ?? "GET", url: url.pathname + url.search, headers: init?.headers as Record<string, string>, ...(init?.body ? { payload: init.body as string } : {}) });
    return new Response(res.statusCode === 204 ? null : res.payload, { status: res.statusCode });
  };

  async http(method: string, path: string, options: { cookie?: string; origin?: string | null; body?: unknown; raw?: Buffer; headers?: Record<string, string> } = {}): Promise<Http> {
    const res = await this.server.inject({
      method, url: path,
      headers: { ...(options.origin ? { origin: options.origin, "x-kyc-csrf": "1" } : {}), ...(options.cookie ? { cookie: options.cookie } : {}), ...options.headers },
      ...(options.raw ? { payload: options.raw } : options.body !== undefined ? { payload: JSON.stringify(options.body) } : {}),
    });
    const json = String(res.headers["content-type"]).includes("json");
    return { status: res.statusCode, body: json ? JSON.parse(res.payload) : null, headers: res.headers, raw: res.rawPayload };
  }

  async admin(tenant: Tenant, role: AdminRole, email = `${role.toLowerCase()}@${tenant.slug}.test`): Promise<Person> {
    const secret = randomBytes(20);
    await createAdmin(this.app, tenant, { email, name: `Test ${role}`, role, password: PASSWORD }, secret);
    const res = await this.signIn(email, PASSWORD, totp(secret, Math.floor(this.time.getTime() / 30_000)));
    return new Person(this, ADMIN, cookieOf(res));
  }
  signIn(email: string, password: string, code: string): Promise<Http> {
    return this.http("POST", "/v1/admin/sign-in", { origin: ADMIN, body: { email, password, code } });
  }

  /** Opens the KYC site the way a browser does after the platform's redirect. */
  async open(redirectUrl: string): Promise<Person> {
    const grant = new URL(redirectUrl).hash.replace("#grant=", "");
    const res = await this.http("POST", "/v1/verification-sessions/exchange-token", { origin: WEB, body: { grant } });
    if (res.status !== 204) throw new Error(`exchange answered ${res.status}`);
    return new Person(this, WEB, cookieOf(res));
  }

  async work(): Promise<void> {
    await processCases(this.app);
    await sendNotifications(this.app);
    await deliverWebhooks(this.app);
  }
  read<T>(work: Parameters<typeof asPlatform<T>>[1]): Promise<T> {
    return asPlatform(this.app, work);
  }
}

export const cookieOf = (res: Http): string => String(res.headers["set-cookie"]).split(";")[0]!;

export class Person {
  constructor(readonly world: World, readonly origin: string, readonly cookie: string) {}
  get(path: string): Promise<Http> {
    return this.world.http("GET", path, { cookie: this.cookie });
  }
  post(path: string, body: unknown = {}): Promise<Http> {
    return this.world.http("POST", path, { cookie: this.cookie, origin: this.origin, body });
  }
  upload(path: string, raw: Buffer): Promise<Http> {
    return this.world.http("POST", path, { cookie: this.cookie, origin: this.origin, raw });
  }
  async step(): Promise<{ id: string; type: string; problem: string | null }> {
    return (await this.get("/v1/me/verification")).body.current_step;
  }
  /** One movement: asks for it, waits as long as the browser films, and sends the pictures. */
  async move(stepId: string): Promise<Http> {
    const asked = await this.post(`/v1/me/steps/${stepId}/challenge`);
    if (asked.status !== 200) return asked;
    this.world.advance(3000);
    return this.upload(`/v1/me/steps/${stepId}/movement`, await photo(1000, 600));
  }
  /** The declaration, up to the worker's answer. */
  async declare(stepId: string): Promise<Http> {
    const begun = await this.post(`/v1/me/steps/${stepId}/declaration`, { consent: true, language: "fa-IR" });
    if (begun.status !== 201) return begun;
    const sent = await this.upload(`/v1/me/steps/${stepId}/declarations/${begun.body.id}/video`, VIDEO);
    await checkDeclarations(this.world.app);
    return sent;
  }
  /** Does the current step if it is one of these, and says which step comes next. */
  async complete(options: { biometric?: boolean; assistant?: boolean; type?: string; until?: string; details?: object } = {}): Promise<void> {
    for (let i = 0; i < 20; i++) {
      const step = await this.step();
      if (!step || step.type === options.until) return;
      const at = `/v1/me/steps/${step.id}`;
      const res = await ({
        WELCOME: async () => this.post(`${at}/consents`, { privacy: true, biometric: options.biometric ?? true, ...(options.assistant ? { assistant: true } : {}), language: "fa-IR" }),
        DEVICE_CHECK: async () => this.post(`${at}/device-check`, { camera: true }),
        DOCUMENT_SELECTION: async () => this.post(`${at}/document`, { country: "IR", type: options.type ?? "NATIONAL_ID" }),
        DOCUMENT_FRONT: async () => this.upload(`${at}/image`, await photo()),
        DOCUMENT_BACK: async () => this.upload(`${at}/image`, await photo()),
        PASSIVE_LIVENESS: async () => this.upload(`${at}/image`, await photo()),
        DOCUMENT_ANALYSIS: async () => this.post(`${at}/details`, options.details ?? DETAILS),
        ACTIVE_LIVENESS: async () => this.move(step.id),
        VIDEO_DECLARATION: async () => this.declare(step.id),
      } as Record<string, () => Promise<Http>>)[step.type]!();
      if (res.status >= 300) throw new Error(`${step.type} answered ${res.status} ${JSON.stringify(res.body)}`);
    }
  }
}

/** 0123456789 has a correct check digit and belongs to a test, not to a person. */
export const DETAILS = { full_name: "سارا نمونه", date_of_birth: "۱۳۷۰/۰۱/۱۵", document_number: "۰۱۲۳۴۵۶۷۸۹", expiry_date: "1410/01/01", calendar: "persian" };

/** Begins like a WebM file. It holds no picture and no sound; the engines in these tests are asked nothing real. */
export const VIDEO = Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), randomBytes(20_000)]);

/** Random grey noise: sharp, and bright enough. It shows nobody. */
export function photo(width = 1200, height = 800, options: { blur?: boolean; dark?: boolean } = {}): Promise<Buffer> {
  let image = sharp(randomBytes(width * height), { raw: { width, height, channels: 1 } });
  if (options.blur) image = image.blur(40);
  if (options.dark) image = image.linear(0.05, 0);
  return image.jpeg({ quality: 90 }).toBuffer();
}
