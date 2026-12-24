import { describe, expect, it } from "vitest";
import { clock, follow, timeLine, type Media } from "../src/components/playback";
import type { RecordingPart } from "../src/types";

const START = Date.parse("2026-12-24T10:00:00.000Z");
const part = (id: string, kind: string, from: number, length: number, status = "COMPLETED"): RecordingPart =>
  ({ id, kind, status, error: null, started_at: new Date(START + from).toISOString(), duration_ms: length, size_bytes: 1, sha256: "0" });

/** A file that plays as a browser would play it. */
class Player implements Media {
  currentTime = 0;
  paused = true;
  ended = false;
  readyState = 4;
  constructor(readonly length: number) {}
  play(): Promise<void> {
    if (this.ended) { this.currentTime = 0; this.ended = false; }
    this.paused = false;
    return Promise.resolve();
  }
  pause(): void { this.paused = true; }
  pass(ms: number): void {
    if (this.paused || this.readyState < 3) return;
    this.currentTime = Math.min(this.length, this.currentTime + ms / 1000);
    if (this.currentTime === this.length) { this.ended = true; this.paused = true; }
  }
}
/** A call of 20 s. The face is shown from 5 s to 9 s, and its file is a little shorter than measured. */
function setup(): { step: (ms: number) => void; at: () => number; call: Player; face: Player } {
  const { tracks } = timeLine([part("call", "CALL", 0, 20_000), part("face", "FACE", 5000, 4000)]);
  const call = new Player(20), face = new Player(3.9);
  const media = new Map([["call", call], ["face", face]]);
  let now = 0;
  return { call, face, at: () => now, step: (ms) => { for (let t = 0; t < ms; t += 100) { call.pass(100); face.pass(100); now = follow(tracks, media, now, 100, true); } } };
}

describe("The time line of a recording", () => {
  it("starts with the first file and leaves out what cannot be played", () => {
    const line = timeLine([part("b", "FACE", 5000, 4000), part("a", "CALL", 0, 20_000), part("c", "CALL", 30_000, 5000, "FAILED")]);
    expect(line).toMatchObject({ origin: START, length: 20_000, tracks: [{ from: 5000, to: 9000 }, { from: 0, to: 20_000 }] });
    expect(timeLine([])).toEqual({ origin: 0, length: 0, tracks: [] });
  });
  it("writes minutes and seconds", () => expect([0, 61_500, 600_000].map(clock)).toEqual(["0:00", "1:01", "10:00"]));
});

describe("Playing several files together", () => {
  it("shows the face only in its time, at the same moment as the call", () => {
    const { step, call, face } = setup();
    step(4000);
    expect([call.paused, face.paused]).toEqual([false, true]);
    step(3000);
    expect(face.paused).toBe(false);
    expect(Math.abs(face.currentTime - (call.currentTime - 5))).toBeLessThan(0.26);
  });
  it("does not start a file again that has ended a little early", () => {
    const { step, call, face } = setup();
    step(12_000);
    expect(face.ended).toBe(true);
    expect(face.currentTime).toBe(3.9);
    expect(call.currentTime).toBeGreaterThan(11);
  });
  it("waits with every file until the slow one has its data", () => {
    const { step, at, call, face } = setup();
    step(4500);
    face.readyState = 1;
    step(3000);
    const waiting = at();
    expect(call.paused).toBe(true);
    step(1000);
    expect(at()).toBe(waiting);
    face.readyState = 4;
    step(1000);
    expect(at()).toBeGreaterThan(waiting + 500);
    expect(Math.abs(face.currentTime - (call.currentTime - 5))).toBeLessThan(0.26);
  });
  it("brings back a file that has drifted, and never moves the sound of the call", () => {
    const { step, call, face } = setup();
    step(6000);
    const before = call.currentTime;
    face.currentTime += 1;
    step(100);
    expect(call.currentTime).toBeCloseTo(before + 0.1, 5);
    expect(Math.abs(face.currentTime - (call.currentTime - 5))).toBeLessThan(0.26);
  });
  it("goes on by itself through a gap between two calls", () => {
    const { tracks } = timeLine([part("a", "CALL", 0, 1000), part("b", "CALL", 3000, 1000)]);
    const a = new Player(1), b = new Player(1);
    let now = 0;
    for (let t = 0; t < 3700; t += 100) { a.pass(100); b.pass(100); now = follow(tracks, new Map([["a", a], ["b", b]]), now, 100, true); }
    expect(now).toBeGreaterThan(3000);
    expect(b.paused).toBe(false);
  });
  it("stops everything on pause", () => {
    const { tracks } = timeLine([part("a", "CALL", 0, 1000)]);
    const a = new Player(1);
    follow(tracks, new Map([["a", a]]), 0, 100, true);
    expect(a.paused).toBe(false);
    expect(follow(tracks, new Map([["a", a]]), 500, 100, false)).toBe(500);
    expect(a.paused).toBe(true);
  });
});
