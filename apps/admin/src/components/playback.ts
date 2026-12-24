import type { RecordingPart } from "@/types";

/** One file on the time line of the whole call. Milliseconds from its first sound. */
export interface Track {
  part: RecordingPart;
  from: number;
  to: number;
}
export interface TimeLine {
  /** The moment that is 0:00. */
  origin: number;
  length: number;
  tracks: Track[];
}
/** The files were made one beside the other. Their start times bring them back together, with a gap where one is missing. */
export function timeLine(parts: RecordingPart[]): TimeLine {
  const good = parts.filter((p) => p.status === "COMPLETED" && p.started_at && p.duration_ms);
  const origin = Math.min(...good.map((p) => Date.parse(p.started_at!)));
  const tracks = good.map((part) => {
    const from = Date.parse(part.started_at!) - origin;
    return { part, from, to: from + part.duration_ms! };
  });
  return { origin: good.length ? origin : 0, length: Math.max(0, ...tracks.map((t) => t.to)), tracks };
}

/** What a player needs of `<audio>` and `<video>`. */
export type Media = Pick<HTMLMediaElement, "currentTime" | "ended" | "paused" | "readyState" | "play" | "pause">;
/** Less than this is not noticed. A smaller limit would make the sound stutter. */
const APART = 0.25;
const CAN_PLAY = 3;

/**
 * Brings every file to the same moment, and returns the moment that is now. The clock is the sound of the
 * call while there is one: it is what people follow, so everything else is moved and never that.
 */
export function follow(tracks: Track[], media: ReadonlyMap<string, Media>, at: number, passed: number, playing: boolean): number {
  const here = tracks.flatMap((track) => {
    const element = media.get(track.part.id);
    if (!element) return [];
    // A file can be a little shorter than was measured. Playing it again at its end would start it from 0:00.
    const over = element.ended && (at - track.from) / 1000 >= element.currentTime - APART;
    return [{ track, element, active: at >= track.from && at < track.to && !over }];
  });
  const active = here.filter((h) => h.active);
  const lead = active.find((h) => h.track.part.kind === "CALL") ?? active[0];
  // While one file waits for data the others wait for it, or its words would come too late.
  const ready = active.every((h) => h.element.readyState >= CAN_PLAY);
  let now = at;
  if (playing && ready) now = lead && !lead.element.paused ? lead.track.from + lead.element.currentTime * 1000 : at + passed;
  for (const { track, element, active: wanted } of here) {
    if (!wanted) {
      if (!element.paused) element.pause();
      continue;
    }
    const place = (now - track.from) / 1000;
    if ((element !== lead?.element || element.paused || !ready) && Math.abs(element.currentTime - place) > APART) element.currentTime = place;
    // The one that waits is told to play: some browsers load nothing before that.
    const run = playing && (ready || element.readyState < CAN_PLAY);
    // Refused only when the page is being left or the file cannot be played, and that is reported by the element itself.
    if (run && element.paused) void element.play().catch(() => undefined);
    if (!run && !element.paused) element.pause();
  }
  return now;
}

export const clock = (ms: number): string => {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};
