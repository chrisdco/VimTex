/**
 * Small counts per day, with nobody's name on them. Whether something is the
 * first of the day is read from the "last time" the team already keeps, so
 * counting people does not mean storing who came when.
 */
import type { TeamContext } from "./types.ts";

export type DailyCount = "rooms_opened" | "people_active" | "exports";
const KEEP_DAYS = 90;
const DAY = 24 * 60 * 60 * 1000;

/** Days are UTC, the same for everyone in the team. */
export const dayOf = (time: number) => new Date(time).toISOString().slice(0, 10);

export function countToday(ctx: TeamContext, what: DailyCount): void {
  const now = ctx.now();
  ctx.sql.run(
    `INSERT INTO usage_days (day, what, n) VALUES (?, ?, 1)
     ON CONFLICT (day, what) DO UPDATE SET n = n + 1`,
    dayOf(now),
    what,
  );
  ctx.sql.run(`DELETE FROM usage_days WHERE day < ?`, dayOf(now - KEEP_DAYS * DAY));
}

/** Counts a person or room once a day. `last` is when they were seen before now. */
export function countFirstToday(ctx: TeamContext, what: DailyCount, last: number | null): void {
  if (last === null || dayOf(last) !== dayOf(ctx.now())) countToday(ctx, what);
}
