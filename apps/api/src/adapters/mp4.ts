import type { FileHandle } from "node:fs/promises";

export interface Mp4 {
  durationMs: number;
  sound: boolean;
  picture: boolean;
}
const CONTAINERS = new Set(["moov", "trak", "mdia"]);
/** The index of an hour of video is about a megabyte. More than this is not one of our files. */
const MAX_INDEX = 64 * 1024 * 1024;

/**
 * Reads the index of an MP4 file. The recorder writes it last, so a file with a complete index was
 * finished and not cut off. Null when this is not such a file. The sound and picture are not decoded.
 */
export async function readMp4(file: FileHandle, size: number): Promise<Mp4 | null> {
  let offset = 0;
  let media = false;
  let index: Buffer | null = null;
  while (offset < size) {
    const head = await read(file, offset, Math.min(16, size - offset));
    if (head.length < 8) return null;
    const type = head.toString("latin1", 4, 8);
    const short = head.readUInt32BE(0);
    const length = short === 1 && head.length === 16 ? Number(head.readBigUInt64BE(8)) : short;
    if (length < 8 || offset + length > size || (offset === 0 && type !== "ftyp")) return null;
    if (type === "moov") {
      if (length > MAX_INDEX) return null;
      index = await read(file, offset, length);
    }
    if (type === "mdat") media = true;
    offset += length;
  }
  if (!index || !media) return null;
  const found: Mp4 = { durationMs: 0, sound: false, picture: false };
  return walk(index, 0, index.length, found) && found.durationMs > 0 ? found : null;
}

function walk(data: Buffer, from: number, to: number, found: Mp4): boolean {
  let at = from;
  while (at + 8 <= to) {
    const length = data.readUInt32BE(at);
    const type = data.toString("latin1", at + 4, at + 8);
    const body = at + 8;
    if (length < 8 || at + length > to) return false;
    if (CONTAINERS.has(type)) {
      if (!walk(data, body, at + length, found)) return false;
    } else if (type === "mvhd" && length >= 40) {
      const long = data[body] === 1;
      const scale = data.readUInt32BE(body + (long ? 20 : 12));
      const duration = long ? Number(data.readBigUInt64BE(body + 24)) : data.readUInt32BE(body + 16);
      found.durationMs = scale ? Math.round((duration / scale) * 1000) : 0;
    } else if (type === "hdlr" && length >= 20) {
      const kind = data.toString("latin1", body + 8, body + 12);
      if (kind === "soun") found.sound = true;
      if (kind === "vide") found.picture = true;
    }
    at += length;
  }
  return at === to;
}

async function read(file: FileHandle, position: number, length: number): Promise<Buffer> {
  const { buffer, bytesRead } = await file.read(Buffer.alloc(length), 0, length, position);
  return buffer.subarray(0, bytesRead);
}
