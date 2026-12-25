import { createHash, createPublicKey, randomBytes, sign, verify, type KeyObject } from "node:crypto";

/**
 * Request signing, in the scheme WingoBingo's partner and agent gateways already use:
 * Ed25519 over one field per line, no trailing newline. The context names this interface
 * and the direction, so a signature made for one can never be used on another.
 */
export const INBOUND = "WB-KYC-V1 platform->kyc";
export const OUTBOUND = "WB-KYC-V1 kyc->platform";
/** A platform's request for one administrator of its own panel. Who that is, is signed with it. */
export const DELEGATED = "WB-KYC-V1 platform-admin->kyc";
export const MAX_SKEW_SECONDS = 300;

export interface Signable {
  context: string;
  method: string;
  path: string;
  body: Buffer;
  /** Only with `DELEGATED`: the `x-wb-admin` header, exactly as sent. */
  admin?: string;
}

export function canonicalString(input: Signable & { timestamp: string; nonce: string }): string {
  return [
    input.context, input.method.toUpperCase(), input.path, input.timestamp, input.nonce,
    createHash("sha256").update(input.body).digest("hex"),
    ...(input.admin === undefined ? [] : [createHash("sha256").update(input.admin).digest("hex")]),
  ].join("\n");
}

export function signRequest(key: KeyObject, keyId: string, input: Signable, now: Date): Record<string, string> {
  const timestamp = String(Math.floor(now.getTime() / 1000));
  const nonce = randomBytes(18).toString("base64url");
  const signature = sign(null, Buffer.from(canonicalString({ ...input, timestamp, nonce })), key).toString("base64");
  return { "x-wb-key-id": keyId, "x-wb-timestamp": timestamp, "x-wb-nonce": nonce, "x-wb-signature": `v1=${signature}` };
}

export interface SignatureHeaders {
  keyId: string;
  timestamp: string;
  nonce: string;
  signature: Buffer;
}

export function readSignatureHeaders(headers: Record<string, unknown>, now: Date): SignatureHeaders | null {
  const [keyId, timestamp, nonce, signature] = ["x-wb-key-id", "x-wb-timestamp", "x-wb-nonce", "x-wb-signature"].map((h) => headers[h]);
  if (typeof keyId !== "string" || !/^[\w-]{1,64}$/.test(keyId)) return null;
  if (typeof timestamp !== "string" || !/^\d{10}$/.test(timestamp)) return null;
  if (typeof nonce !== "string" || !/^[\w-]{16,64}$/.test(nonce)) return null;
  const match = typeof signature === "string" ? /^v1=([A-Za-z0-9+/]{86}==)$/.exec(signature) : null;
  if (!match) return null;
  if (Math.abs(now.getTime() / 1000 - Number(timestamp)) > MAX_SKEW_SECONDS) return null;
  return { keyId, timestamp, nonce, signature: Buffer.from(match[1]!, "base64") };
}

export function verifySignature(publicKeyPem: string, headers: SignatureHeaders, input: Signable): boolean {
  const key = createPublicKey(publicKeyPem);
  if (key.asymmetricKeyType !== "ed25519") return false;
  return verify(null, Buffer.from(canonicalString({ ...input, timestamp: headers.timestamp, nonce: headers.nonce })), key, headers.signature);
}
