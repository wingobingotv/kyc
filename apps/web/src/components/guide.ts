"use client";
import { useEffect, useRef, useState, type RefObject } from "react";

/** What would make the photo better, or "good". Each has a text, `guide.<name>`. */
export type Advice = "dark" | "bright" | "still" | "blurred" | "good";
const LOOK_EVERY = 300;
const WIDTH = 480;

/** Loose limits, like the server's own (QUALITY in the API). The server decides; this only saves the user a round trip. */
export function advise(now: Uint8Array, before: Uint8Array | null, width: number, height: number): Advice {
  let [light, moved, sum, squares] = [0, 0, 0, 0];
  for (let i = 0; i < now.length; i++) {
    light += now[i]!;
    if (before) moved += Math.abs(now[i]! - before[i]!);
  }
  light /= now.length;
  if (light < 50) return "dark";
  if (light > 225) return "bright";
  if (!before || moved / now.length > 6) return "still";
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const i = y * width + x;
      const edge = 4 * now[i]! - now[i - 1]! - now[i + 1]! - now[i - width]! - now[i + width]!;
      sum += edge;
      squares += edge * edge;
    }
  }
  const n = (width - 2) * (height - 2);
  return Math.sqrt(squares / n - (sum / n) ** 2) < 5 ? "blurred" : "good";
}

function grey(video: HTMLVideoElement, canvas: HTMLCanvasElement): Uint8Array {
  canvas.width = WIDTH;
  canvas.height = Math.round((WIDTH * video.videoHeight) / video.videoWidth);
  const context = canvas.getContext("2d", { willReadFrequently: true })!;
  context.drawImage(video, 0, 0, canvas.width, canvas.height);
  const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
  return Uint8Array.from({ length: data.length / 4 }, (_, i) => (data[i * 4]! * 3 + data[i * 4 + 1]! * 6 + data[i * 4 + 2]!) / 10);
}

/**
 * Looks at the live picture and says what to change. `steady` is called once, when everything has been
 * good for a while. Nothing leaves the browser for this.
 */
export function useGuide(video: RefObject<HTMLVideoElement | null>, on: boolean, steady: (() => void) | null): Advice | null {
  const [shown, setShown] = useState<Advice | null>(null);
  const act = useRef(steady);
  useEffect(() => { act.current = steady; });
  useEffect(() => {
    if (!on) return;
    const canvas = document.createElement("canvas");
    let before: Uint8Array | null = null;
    let [last, same, seen]: [Advice | null, number, number] = [null, 0, 0];
    const timer = setInterval(() => {
      if (!video.current?.videoWidth) return;
      const now = grey(video.current, canvas);
      const advice = advise(now, before?.length === now.length ? before : null, canvas.width, canvas.height);
      before = now;
      same = advice === last ? same + 1 : 1;
      last = advice;
      seen++;
      // Three times the same, so that the text does not flicker.
      if (same === 3) setShown(advice);
      if (advice === "good" && same >= 6 && seen >= 10 && act.current) {
        const go = act.current;
        act.current = null;
        go();
      }
    }, LOOK_EVERY);
    return () => {
      clearInterval(timer);
      setShown(null);
    };
  }, [video, on]);
  return shown;
}
