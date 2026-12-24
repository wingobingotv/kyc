import { ApiError } from "../core/app.js";

/** Counts per minute in this process. With several API containers, each one counts for itself. */
export function limiter(now: () => Date): (key: string, perMinute: number) => void {
  let minute = 0;
  let counts = new Map<string, number>();
  return (key, perMinute) => {
    const current = Math.floor(now().getTime() / 60_000);
    if (current !== minute) {
      minute = current;
      counts = new Map();
    }
    const count = (counts.get(key) ?? 0) + 1;
    counts.set(key, count);
    if (count > perMinute) throw new ApiError(429, "RATE_LIMITED", "Too many requests. Wait a minute.");
  };
}
