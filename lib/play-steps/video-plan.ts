import { holdMs } from "./line.ts";

/** When each line of a recorded derivation comes in and goes. */

export const FADE_MS = 500;

export type VideoPlan = { starts: number[]; total: number };

export function planVideo(lines: { tex: string; words: string }[], speed = 1): VideoPlan {
  let total = 0;
  const starts = lines.map(({ tex, words }) => {
    const start = total;
    total += FADE_MS + holdMs(tex, words) / speed;
    return start;
  });
  return { starts, total };
}

/** The line on show at a moment, and how far it has faded in (0 to 1). */
export function lineAt(plan: VideoPlan, ms: number): { at: number; shown: number } {
  let at = 0;
  while (at + 1 < plan.starts.length && plan.starts[at + 1]! <= ms) at += 1;
  const shown = (ms - (plan.starts[at] ?? 0)) / FADE_MS;
  return { at, shown: Math.max(0, Math.min(1, shown)) };
}
