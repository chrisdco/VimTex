/**
 * How much a team may hold. Plain data, read by the server to refuse and by the
 * browser to draw the usage page. Nothing here is sold: every team is on "free".
 */

export type PlanLimits = {
  people: number | null;
  rooms: number | null;
  /** Invites that can still be used. */
  invites: number | null;
  /** Notes and their versions together, in bytes. */
  storage: number | null;
  /** Browsers one person can be signed in on; the oldest is signed out. */
  devices: number | null;
  /** How long the activity log is kept. */
  logDays: number | null;
};
export type LimitKey = keyof PlanLimits;

/** null means no limit. */
export const PLANS = {
  free: { people: 200, rooms: 1000, invites: 100, storage: 2 * 1024 ** 3, devices: 20, logDays: 365 },
  // Not in use. They show that a plan is only another row.
  team: { people: 1000, rooms: 10_000, invites: 500, storage: 50 * 1024 ** 3, devices: 20, logDays: 1095 },
  "self-hosted": { people: null, rooms: null, invites: null, storage: null, devices: 20, logDays: 365 },
} as const satisfies Record<string, PlanLimits>;
export type Plan = keyof typeof PLANS;

/** The one place that decides which plan a team has. */
export const CURRENT_PLAN: Plan = "free";

export function limit(plan: Plan, key: LimitKey): number | null {
  return PLANS[plan][key];
}

/** "warning" from 80 percent, so there is time to act before "full". */
export function levelOf(used: number, max: number | null): "ok" | "warning" | "full" {
  if (max === null || used < max * 0.8) return "ok";
  return used < max ? "warning" : "full";
}

export function readableBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1000 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value < 10 ? Math.round(value * 10) / 10 : Math.round(value)} ${units[unit]}`;
}
