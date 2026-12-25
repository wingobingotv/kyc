import { createHash, createPublicKey, randomBytes, randomUUID, sign, verify, type KeyObject } from "node:crypto";

/**
 * A pretend gaming platform. It shows how a real one connects, and it shares no code with the
 * KYC service on purpose: if both sides had the same mistake in the signature, no test would see it.
 */
export interface PlatformOptions {
  apiOrigin: string;
  keyId: string;
  privateKey: KeyObject;
  publicOrigin: string;
  fetch?: typeof fetch;
  now?: () => Date;
}

interface CaseState { caseId: string; status: string; version: number }
interface KycEvent { id: string; type: string; data: { case_id: string; external_user_id: string; status: string; case_version: number } }

const DONE = ["APPROVED", "CANCELLED"];

export class Platform {
  readonly cases = new Map<string, CaseState>();
  readonly events: KycEvent[] = [];
  private readonly seen = new Set<string>();
  private readonly nonces = new Set<string>();
  private readonly keys = new Map<string, KeyObject>();
  private readonly options: PlatformOptions;
  private readonly fetch: typeof fetch;
  private readonly now: () => Date;

  constructor(options: PlatformOptions) {
    this.options = options;
    this.fetch = options.fetch ?? fetch;
    this.now = options.now ?? (() => new Date());
  }

  async call<T>(method: "GET" | "POST", path: string, body?: object, idempotencyKey: string = randomUUID()): Promise<{ status: number; body: T }> {
    const raw = body ? JSON.stringify(body) : "";
    const timestamp = String(Math.floor(this.now().getTime() / 1000));
    const nonce = randomBytes(16).toString("hex");
    const lines = ["WB-KYC-V1 platform->kyc", method, path, timestamp, nonce, createHash("sha256").update(raw).digest("hex")];
    const response = await this.fetch(this.options.apiOrigin + path, {
      method,
      headers: {
        "content-type": "application/json",
        "x-wb-key-id": this.options.keyId,
        "x-wb-timestamp": timestamp,
        "x-wb-nonce": nonce,
        "x-wb-signature": `v1=${sign(null, Buffer.from(lines.join("\n")), this.options.privateKey).toString("base64")}`,
        ...(method === "POST" ? { "idempotency-key": idempotencyKey } : {}),
      },
      ...(raw ? { body: raw } : {}),
    });
    const text = await response.text();
    return { status: response.status, body: (text ? JSON.parse(text) : null) as T };
  }

  async requireVerification(userId: string, email?: string, callMode: "guided" | "chat" | "voice" | "video" | "hybrid" = "guided"): Promise<CaseState> {
    const { status, body } = await this.call<{ case_id: string; status: string; case_version: number }>("POST", "/v1/verification-cases", {
      external_user_id: userId, reason_code: "CUMULATIVE_THRESHOLD", workflow_id: "standard_identity_verification", language: "fa-IR", call_mode: callMode,
      ...(email ? { contact: { email } } : {}),
      external_account_policy: { mandatory_verification: true, redirect_after_login: true, restriction_level: "WITHDRAWAL_BLOCKED" },
    });
    if (status >= 300) throw new Error(`KYC answered ${status}`);
    this.remember(userId, { caseId: body.case_id, status: body.status, version: body.case_version });
    return this.cases.get(userId)!;
  }

  /** Tells the KYC service that something has happened. Its rules decide what follows. The same id twice counts once. */
  async sendSignal(userId: string, type: string, attributes: Record<string, string | number | boolean>, id: string = randomUUID()): Promise<{ case_id: string | null; investigation: boolean }> {
    const { status, body } = await this.call<{ investigation: boolean; verification_case: { case_id: string; status: string; case_version: number } | null }>("POST", "/v1/risk-events", {
      source_event_id: id, external_user_id: userId, type, occurred_at: this.now().toISOString(), language: "fa-IR", attributes,
    });
    if (status !== 200) throw new Error(`KYC answered ${status}`);
    const c = body.verification_case;
    if (c) this.remember(userId, { caseId: c.case_id, status: c.status, version: c.case_version });
    return { case_id: c?.case_id ?? null, investigation: body.investigation };
  }

  /** After the platform's own login check. Returns where to send the browser, or null when nothing is required. */
  async afterLogin(userId: string): Promise<string | null> {
    const c = this.cases.get(userId);
    if (!c || DONE.includes(c.status) || c.status === "EXPIRED") return null;
    const { status, body } = await this.call<{ redirect_url: string }>("POST", "/v1/verification-sessions", { case_id: c.caseId, external_user_id: userId, return_url: `${this.options.publicOrigin}/account` });
    if (status !== 201) throw new Error(`KYC answered ${status}`);
    return body.redirect_url;
  }

  /** Enforced here, in the platform's backend, from its own saved state. It holds even when the KYC service is down. */
  mayWithdraw(userId: string): boolean {
    const c = this.cases.get(userId);
    return !c || DONE.includes(c.status);
  }

  async receiveWebhook(headers: Record<string, string | undefined>, path: string, raw: Buffer): Promise<number> {
    const { "x-wb-key-id": keyId, "x-wb-timestamp": timestamp, "x-wb-nonce": nonce, "x-wb-signature": signature } = headers;
    if (!keyId || !timestamp || !nonce || !signature?.startsWith("v1=")) return 401;
    if (Math.abs(this.now().getTime() / 1000 - Number(timestamp)) > 300 || this.nonces.has(nonce)) return 401;
    const key = await this.kycKey(keyId);
    const lines = ["WB-KYC-V1 kyc->platform", "POST", path, timestamp, nonce, createHash("sha256").update(raw).digest("hex")];
    if (!key || !verify(null, Buffer.from(lines.join("\n")), key, Buffer.from(signature.slice(3), "base64"))) return 401;
    this.nonces.add(nonce);
    const event = JSON.parse(raw.toString("utf8")) as KycEvent;
    if (this.seen.has(event.id)) return 200;
    this.seen.add(event.id);
    this.events.push(event);
    this.remember(event.data.external_user_id, { caseId: event.data.case_id, status: event.data.status, version: event.data.case_version });
    return 200;
  }

  /** Finds what missed events would have said. */
  async reconcile(since: Date): Promise<void> {
    let cursor: string | null = null;
    do {
      const query: string = `?updated_since=${encodeURIComponent(since.toISOString())}${cursor ? `&cursor=${cursor}` : ""}`;
      const { status, body } = await this.call<{ items: { case_id: string; external_user_id: string; status: string; case_version: number }[]; next_cursor: string | null }>("GET", `/v1/verification-cases${query}`);
      if (status !== 200) throw new Error(`KYC answered ${status}`);
      for (const c of body.items) this.remember(c.external_user_id, { caseId: c.case_id, status: c.status, version: c.case_version });
      cursor = body.next_cursor;
    } while (cursor);
  }

  /** Events can arrive in any order, so an older version of the same case never replaces a newer one. */
  private remember(userId: string, next: CaseState): void {
    const current = this.cases.get(userId);
    if (current?.caseId === next.caseId && current.version >= next.version) return;
    this.cases.set(userId, next);
  }

  private async kycKey(keyId: string): Promise<KeyObject | undefined> {
    if (!this.keys.has(keyId)) {
      const response = await this.fetch(`${this.options.apiOrigin}/v1/keys`);
      for (const k of (await response.json()) as { key_id: string; public_key: string }[]) this.keys.set(k.key_id, createPublicKey(k.public_key));
    }
    return this.keys.get(keyId);
  }
}
