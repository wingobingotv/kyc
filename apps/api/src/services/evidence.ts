import sharp from "sharp";
import { ApiError, cipherFor, notFound, type App, type Tx } from "../core/app.js";
import { newToken, sha256, sha256Hex, uuid } from "../core/crypto.js";
import type { Evidence, Tenant } from "../gen/client.js";
import { audit, type Actor } from "./records.js";
import { publicId } from "../core/app.js";

export const MAX_UPLOAD_BYTES = 12 * 1024 * 1024;
const FORMATS: Record<string, string> = { jpeg: "image/jpeg", png: "image/png", webp: "image/webp" };
/** Pictures and videos of the person. They are deleted sooner than the documents. */
export const PERSON_KINDS = ["SELFIE", "LIVENESS_1", "LIVENESS_2", "LIVENESS_3", "DECLARATION"];
const folderOf = (kind: string): string => kind === "SELFIE" ? "facial-evidence" : kind.startsWith("LIVENESS") ? "liveness" : kind === "DECLARATION" ? "declarations" : "documents";

/**
 * Lowest quality a person could still work with. These are deliberately loose starting
 * values, not calibrated ones: they catch a covered lens or a smeared photo, nothing finer.
 */
export const QUALITY = { minLongSide: 900, minShortSide: 540, minBrightness: 35, maxBrightness: 245, minSharpness: 4 };

export interface CheckedImage {
  contentType: string;
  /** Null when the picture is usable, otherwise what the user should change. */
  problem: "TOO_SMALL" | "TOO_DARK" | "TOO_BRIGHT" | "BLURRED" | null;
}

/** Decodes the file for real. What it claims to be is never trusted. */
export async function checkImage(data: Buffer): Promise<CheckedImage> {
  const invalid = new ApiError(400, "FILE_INVALID", "The file is not a readable JPEG, PNG or WebP image.");
  try {
    const image = sharp(data, { limitInputPixels: 50_000_000, failOn: "error" });
    const { format, width, height } = await image.metadata();
    const contentType = FORMATS[format ?? ""];
    if (!contentType || !width || !height) throw invalid;
    if (Math.max(width, height) < QUALITY.minLongSide || Math.min(width, height) < QUALITY.minShortSide) return { contentType, problem: "TOO_SMALL" };
    const grey = await image.clone().rotate().resize({ width: 800, height: 800, fit: "inside" }).greyscale().raw().toBuffer({ resolveWithObject: true });
    const mean = grey.data.reduce((sum, v) => sum + v, 0) / grey.data.length;
    if (mean < QUALITY.minBrightness) return { contentType, problem: "TOO_DARK" };
    if (mean > QUALITY.maxBrightness) return { contentType, problem: "TOO_BRIGHT" };
    return { contentType, problem: sharpness(grey.data, grey.info.width, grey.info.height) < QUALITY.minSharpness ? "BLURRED" : null };
  } catch (err) {
    if (err instanceof ApiError) throw err;
    throw invalid;
  }
}

/** Standard deviation of the Laplacian: edges raise it, blur lowers it. */
function sharpness(px: Buffer, w: number, h: number): number {
  let [sum, squares, n] = [0, 0, 0];
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      const v = 4 * px[i]! - px[i - 1]! - px[i + 1]! - px[i - w]! - px[i + w]!;
      sum += v;
      squares += v * v;
      n++;
    }
  }
  return Math.sqrt(squares / n - (sum / n) ** 2);
}

export interface StoredObject {
  id: string;
  objectKey: string;
  sha256: string;
  sizeBytes: number;
}

/** Encrypts and stores. Done before the database transaction, which then either claims the object or the caller removes it. */
export async function storeObject(app: App, tenant: Tenant, caseId: string, kind: string, data: Buffer): Promise<StoredObject> {
  const id = uuid();
  const objectKey = `tenant/${tenant.id}/cases/${caseId}/${folderOf(kind)}/${id}`;
  await app.storage.put(objectKey, cipherFor(app, tenant).bytes(data, objectKey));
  return { id, objectKey, sha256: sha256Hex(data), sizeBytes: data.length };
}

/** Adds a stored file to the case. An earlier one of the same kind stays as history and no longer counts. */
export async function addEvidence(app: App, tx: Tx, tenant: Tenant, step: { id: string; caseId: string }, kind: string, contentType: string, stored: StoredObject): Promise<void> {
  await tx.evidence.updateMany({ where: { stepId: step.id, kind, supersededAt: null }, data: { supersededAt: app.now() } });
  const version = (await tx.evidence.count({ where: { stepId: step.id, kind } })) + 1;
  await tx.evidence.create({ data: { ...stored, tenantId: tenant.id, caseId: step.caseId, stepId: step.id, kind, contentType, version, createdAt: app.now() } });
  await audit(app, tx, { tenantId: tenant.id, actor: { type: "user", id: null }, action: "evidence.store", targetType: "evidence", targetId: publicId("evd", stored.id), caseId: step.caseId, data: { kind, sha256: stored.sha256 } });
}
/** After a transaction that did not claim the file. */
export async function dropObject(app: App, stored: StoredObject | null): Promise<void> {
  if (stored) await app.storage.delete(stored.objectKey).catch(() => app.log.error({ evidence: stored.id }, "orphaned object"));
}

/** Decrypts and proves that the file is the one that was submitted. */
export async function readObject(app: App, tenant: Tenant, evidence: Pick<Evidence, "objectKey" | "sha256">): Promise<Buffer> {
  const data = cipherFor(app, tenant).readBytes(await app.storage.get(evidence.objectKey), evidence.objectKey);
  if (sha256Hex(data) !== evidence.sha256) throw new Error("Evidence does not match its hash");
  return data;
}

export const evidenceView = (e: Evidence): object => ({
  id: publicId("evd", e.id), kind: e.kind, content_type: e.contentType, sha256: e.sha256, version: e.version, superseded: e.supersededAt !== null, deleted: e.deletedAt !== null, created_at: e.createdAt.toISOString(),
});

/** A link for one view within a minute. The stated reason and the reviewer are on record before it exists. */
export async function grantAccess(app: App, tx: Tx, tenant: Tenant, evidenceId: string, reason: string, actor: Actor): Promise<{ url: string; expires_at: string }> {
  const evidence = await tx.evidence.findUnique({ where: { id: evidenceId } });
  if (!evidence || evidence.deletedAt) throw notFound();
  const { token, hash } = newToken();
  const expiresAt = new Date(app.now().getTime() + 60_000);
  await tx.evidenceAccess.create({ data: { id: uuid(), tenantId: tenant.id, evidenceId, adminId: actor.id!, reason, tokenHash: new Uint8Array(hash), expiresAt, createdAt: app.now() } });
  await audit(app, tx, { tenantId: tenant.id, actor, action: "evidence.open", targetType: "evidence", targetId: publicId("evd", evidenceId), caseId: evidence.caseId, data: { kind: evidence.kind } });
  return { url: `${app.config.apiOrigin}/v1/evidence-content/${token}`, expires_at: expiresAt.toISOString() };
}

/** Uses the link. It works once, and only for the administrator it was made for. */
export async function useAccess(app: App, tx: Tx, token: string, adminId: string): Promise<Evidence> {
  const access = await tx.evidenceAccess.findUnique({ where: { tokenHash: new Uint8Array(sha256(token)) }, include: { evidence: true } });
  if (!access || access.adminId !== adminId || access.evidence.deletedAt) throw notFound();
  const used = await tx.evidenceAccess.updateMany({ where: { id: access.id, usedAt: null, expiresAt: { gt: app.now() } }, data: { usedAt: app.now() } });
  if (used.count !== 1) throw notFound();
  return access.evidence;
}

/** What the reviewer sees is a fresh picture made from the pixels: nothing else in the upload reaches a browser. */
export const renderForReview = (data: Buffer): Promise<Buffer> =>
  sharp(data, { limitInputPixels: 50_000_000 }).rotate().resize({ width: 2000, height: 2000, fit: "inside", withoutEnlargement: true }).jpeg({ quality: 88 }).toBuffer();
