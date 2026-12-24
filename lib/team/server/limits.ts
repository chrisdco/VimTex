/** Counts what a team holds, and refuses to add more than its plan allows. */
import { CURRENT_PLAN, limit, readableBytes } from "../plans.ts";
import { TeamError } from "./http.ts";
import type { TeamContext } from "./types.ts";

export type CountedKey = "people" | "rooms" | "invites" | "storage";

/** Rooms being added right now. Adding one waits for the room, so two could pass at once. */
const adding = new WeakMap<TeamContext, number>();

const count = (ctx: TeamContext, query: string, ...params: number[]) =>
  Number(ctx.sql.all<{ n: number | null }>(query, ...params)[0]!.n ?? 0);

/** Always counted from the real rows. Only storage is a stored number, measured in usage.ts. */
export function used(ctx: TeamContext, key: CountedKey): number {
  switch (key) {
    case "people":
      return count(ctx, `SELECT COUNT(*) AS n FROM members WHERE removed_at IS NULL`);
    case "rooms":
      return count(ctx, `SELECT COUNT(*) AS n FROM rooms`) + (adding.get(ctx) ?? 0);
    case "invites":
      return count(ctx, `SELECT COUNT(*) AS n FROM invites WHERE expires_at > ? AND uses < max_uses`, ctx.now());
    case "storage":
      return count(ctx, `SELECT SUM(bytes) AS n FROM room_stats`);
  }
}

const REFUSAL: Record<CountedKey, (max: number) => string> = {
  people: (max) => `This team has ${max} people, the most it can have. An admin can remove someone first.`,
  rooms: (max) => `This team has ${max} rooms, the most it can have. Move one to trash or out of the team first.`,
  invites: (max) => `This team has ${max} open invites, the most it can have. Cancel some first.`,
  storage: (max) =>
    `This team's notes and versions fill all ${readableBytes(max)} of its storage. An admin can delete rooms from the trash first. Existing rooms keep working.`,
};

/** Call before adding something. Only new things are refused; what exists keeps working. */
export function requireSpace(ctx: TeamContext, key: CountedKey): void {
  const max = limit(CURRENT_PLAN, key);
  if (max !== null && used(ctx, key) >= max) throw new TeamError(409, REFUSAL[key](max));
}

/** Holds a place for a new room while the room itself is asked. */
export async function withRoomPlace<T>(ctx: TeamContext, add: () => Promise<T>): Promise<T> {
  requireSpace(ctx, "rooms");
  requireSpace(ctx, "storage");
  adding.set(ctx, (adding.get(ctx) ?? 0) + 1);
  try {
    return await add();
  } finally {
    adding.set(ctx, adding.get(ctx)! - 1);
  }
}
