import { canAssign } from "../../policy.ts";
import { TeamError, type Route } from "../http.ts";
import { dropFromRooms, findMember } from "../members.ts";
import type { TeamFeature } from "../types.ts";

/**
 * Guest access that ends by itself. Every request checks the date, so nothing
 * depends on the job being on time; the job closes rooms that are still open.
 * The person stays in the list, so an admin can extend them in one step.
 */

const LONGEST = 3 * 366 * 24 * 60 * 60 * 1000;

/** Reads an end date from a request. Null means no end. */
export function endDate(value: unknown, now: number): number | null {
  if (value === null) return null;
  if (!Number.isSafeInteger(value) || (value as number) <= now) {
    throw new TeamError(400, "Choose an end date in the future.");
  }
  if ((value as number) > now + LONGEST) {
    throw new TeamError(400, "An end date can be three years away at most.");
  }
  return value as number;
}

const routes: Route[] = [
  {
    method: "PATCH",
    path: /^members\/(\w+)\/end$/,
    can: "member.manage",
    run({ ctx, params, body }, actor) {
      const member = findMember(ctx, params[0]!);
      if (!member) throw new TeamError(404, "That person is not in this team.");
      if (member.role !== "guest" || !canAssign(actor.role, member.role)) {
        throw new TeamError(400, "Only a guest can have an end date.");
      }
      const endsAt = endDate(body.endsAt ?? null, ctx.now());
      ctx.sql.run(`UPDATE members SET ends_at = ?, ended_at = NULL WHERE id = ?`, endsAt, member.id);
      ctx.record(actor, {
        action: "member.end_changed",
        target: member.id,
        detail: { name: member.name, endsAt },
      });
      if (endsAt !== null) ctx.wakeAt(endsAt);
      return { body: { member: findMember(ctx, member.id) } };
    },
  },
];

export const guests: TeamFeature = {
  name: "guests",
  routes,
  async job(ctx) {
    const [next] = ctx.sql.all<{ id: string; name: string; ends_at: number }>(
      `SELECT id, name, ends_at FROM members
       WHERE ends_at IS NOT NULL AND ended_at IS NULL AND removed_at IS NULL
       ORDER BY ends_at LIMIT 1`,
    );
    if (!next) return null;
    if (next.ends_at > ctx.now()) return next.ends_at;
    ctx.sql.run(`UPDATE members SET ended_at = ? WHERE id = ?`, ctx.now(), next.id);
    ctx.record(null, { action: "member.access_ended", target: next.id, detail: { name: next.name } });
    await dropFromRooms(ctx, next.id);
    // One person per run keeps each run small. Come back at once for the next.
    return ctx.now();
  },
};
