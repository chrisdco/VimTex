import { TeamError } from "./http.ts";
import type { TeamContext } from "./types.ts";

const WINDOW_MS = 60 * 1000;
const windows = new WeakMap<TeamContext, Map<string, { count: number; endsAt: number }>>();

/** Allows `max` calls a minute for each key. Kept in memory: it guards against
 *  loops and floods, and is not a quota, so a restart may forget it. */
export function limitCalls(ctx: TeamContext, key: string, max: number): void {
  const seen = windows.get(ctx) ?? new Map();
  windows.set(ctx, seen);
  const now = ctx.now();
  for (const [k, w] of seen) if (w.endsAt <= now) seen.delete(k);
  const window = seen.get(key) ?? { count: 0, endsAt: now + WINDOW_MS };
  seen.set(key, window);
  window.count += 1;
  if (window.count > max) {
    const seconds = Math.ceil((window.endsAt - now) / 1000);
    throw new TeamError(429, `Too many requests. Try again in ${seconds} seconds.`, {
      "retry-after": String(seconds),
    });
  }
}
