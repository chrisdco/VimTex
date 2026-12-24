const BASE_MS = 1_000;
const MAX_MS = 30_000;
/** A full room empties slowly; asking more often only adds load. */
const FULL_BASE_MS = 15_000;
const FULL_MAX_MS = 120_000;

/**
 * Wait before the next join, growing with each failure. Spread over 75–125 % so
 * readers of one page, who all fail together, do not all come back together.
 */
export function embedRetryDelay(
  failures: number,
  roomFull: boolean,
  random: () => number = Math.random,
): number {
  const base = roomFull ? FULL_BASE_MS : BASE_MS;
  const max = roomFull ? FULL_MAX_MS : MAX_MS;
  const wait = Math.min(max, base * 2 ** Math.min(Math.max(failures, 1) - 1, 10));
  return Math.round(wait * (0.75 + random() * 0.5));
}
