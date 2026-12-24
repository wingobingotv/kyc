import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, scrypt, timingSafeEqual } from "node:crypto";

export const sha256 = (data: Buffer | string): Buffer => createHash("sha256").update(data).digest();
export const sha256Hex = (data: Buffer | string): string => sha256(data).toString("hex");

/** 256 random bits. Only the hash is ever stored. */
export function newToken(): { token: string; hash: Buffer } {
  const token = randomBytes(32).toString("base64url");
  return { token, hash: sha256(token) };
}

/** UUIDv7: ids sort by creation time, which keeps the indexes compact. */
export function uuid(now = Date.now()): string {
  const b = randomBytes(16);
  b.writeUIntBE(now, 0, 6);
  b[6] = (b[6]! & 0x0f) | 0x70;
  b[8] = (b[8]! & 0x3f) | 0x80;
  const h = b.toString("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/** AES-256-GCM: version, 12-byte IV, 16-byte tag, ciphertext. `context` ties the text to where it is stored. */
export function seal(key: Buffer, plain: Buffer, context: string): Buffer {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv).setAAD(Buffer.from(context));
  const body = Buffer.concat([cipher.update(plain), cipher.final()]);
  return Buffer.concat([Buffer.from([1]), iv, cipher.getAuthTag(), body]);
}

export function open(key: Buffer, sealed: Uint8Array, context: string): Buffer {
  const data = Buffer.from(sealed);
  if (data[0] !== 1 || data.length < 29) throw new Error("Unknown encryption format");
  const decipher = createDecipheriv("aes-256-gcm", key, data.subarray(1, 13)).setAAD(Buffer.from(context));
  decipher.setAuthTag(data.subarray(13, 29));
  return Buffer.concat([decipher.update(data.subarray(29)), decipher.final()]);
}

/** One tenant's key: stored wrapped by the master key, unwrapped only in memory. */
export class TenantCipher {
  constructor(private readonly key: Buffer) {}

  static wrapNew(master: Buffer, tenantId: string): Buffer {
    return seal(master, randomBytes(32), `tenant-key:${tenantId}`);
  }
  static unwrap(master: Buffer, tenantId: string, wrapped: Uint8Array): TenantCipher {
    return new TenantCipher(open(master, wrapped, `tenant-key:${tenantId}`));
  }

  text(value: string, context: string): Uint8Array<ArrayBuffer> {
    return new Uint8Array(seal(this.key, Buffer.from(value, "utf8"), context));
  }
  readText(sealed: Uint8Array, context: string): string {
    return open(this.key, sealed, context).toString("utf8");
  }
  bytes(value: Buffer, context: string): Buffer {
    return seal(this.key, value, context);
  }
  readBytes(sealed: Uint8Array, context: string): Buffer {
    return open(this.key, sealed, context);
  }
}

const SCRYPT = { N: 1 << 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
const derive = (password: string, salt: Buffer): Promise<Buffer> =>
  new Promise((resolve, reject) => scrypt(password.normalize("NFKC"), salt, 32, SCRYPT, (err, key) => (err ? reject(err) : resolve(key))));

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  return `scrypt$${salt.toString("base64")}$${(await derive(password, salt)).toString("base64")}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [, salt, hash] = stored.split("$");
  if (!salt || !hash) return false;
  return timingSafeEqual(await derive(password, Buffer.from(salt, "base64")), Buffer.from(hash, "base64"));
}

const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
export function base32(data: Buffer): string {
  let bits = "";
  for (const byte of data) bits += byte.toString(2).padStart(8, "0");
  return (bits.match(/.{1,5}/g) ?? []).map((chunk) => B32[parseInt(chunk.padEnd(5, "0"), 2)]).join("");
}

/** RFC 6238, SHA-1, 30 seconds, 6 digits: what authenticator apps expect. */
export function totp(secret: Buffer, step: number): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const mac = createHmac("sha1", secret).update(counter).digest();
  const offset = mac[19]! & 0x0f;
  return String((mac.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).padStart(6, "0");
}

/** Returns the matching time step, or null. A step at or before `lastStep` was already used. */
export function verifyTotp(secret: Buffer, code: string, lastStep: number, now: Date): number | null {
  const current = Math.floor(now.getTime() / 30_000);
  for (const step of [current - 1, current, current + 1]) {
    if (step > lastStep && timingSafeEqual(Buffer.from(totp(secret, step)), Buffer.from(code))) return step;
  }
  return null;
}
