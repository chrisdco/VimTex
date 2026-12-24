import { LINK_POLICIES, linksWider, type LinkPolicy } from "../../contract.ts";
import type { TeamContext, TeamFeature } from "../types.ts";

/**
 * When a team narrows what links may allow, its rooms follow. The new rule is
 * written down first; rooms are told by a job, again and again until each has heard.
 */

const AT_ONCE = 40;

function narrow(ctx: TeamContext, most: LinkPolicy, actor: { id: string; name: string } | null): void {
  const wider = LINK_POLICIES.filter((p) => linksWider(p, most));
  if (wider.length === 0) return;
  const list = wider.map(() => "?").join(", ");
  ctx.sql.run(
    `INSERT OR REPLACE INTO pending_links (room_id)
     SELECT id FROM rooms WHERE link_policy IN (${list})`,
    ...wider,
  );
  ctx.sql.run(`UPDATE rooms SET link_policy = ? WHERE link_policy IN (${list})`, most, ...wider);
  const from = ctx.settings().defaultLinkPolicy;
  if (linksWider(from, most)) {
    // Otherwise adding a room would ask for more than the team allows.
    ctx.sql.run(
      `INSERT OR REPLACE INTO settings (key, value) VALUES ('defaultLinkPolicy', ?)`,
      JSON.stringify(most),
    );
    ctx.record(actor, {
      action: "team.setting_changed",
      detail: { setting: "defaultLinkPolicy", from, to: most },
    });
  }
  ctx.wakeAt(ctx.now());
}

export const linkRules: TeamFeature = {
  name: "link-rules",
  schema: [
    [`CREATE TABLE pending_links (room_id TEXT PRIMARY KEY, tries INTEGER NOT NULL DEFAULT 0)`],
  ],
  onEvent(ctx, entry) {
    if (entry.action !== "team.setting_changed" || entry.detail.setting !== "maxLinkPolicy") return;
    const actor = entry.actorId ? { id: entry.actorId, name: entry.actorName } : null;
    narrow(ctx, entry.detail.to as LinkPolicy, actor);
  },
  async job(ctx) {
    const policyOf = (roomId: string) =>
      ctx.sql.all<{ link_policy: LinkPolicy }>(`SELECT link_policy FROM rooms WHERE id = ?`, roomId)[0]
        ?.link_policy;
    const rows = ctx.sql.all<{ room_id: string }>(
      `SELECT room_id FROM pending_links ORDER BY tries, room_id LIMIT ?`,
      AT_ONCE,
    );
    await Promise.all(
      rows.map(async ({ room_id }) => {
        const policy = policyOf(room_id);
        const result = policy
          ? await ctx.rooms.setLinkPolicy(room_id, ctx.teamId, policy).catch(() => null)
          : { ok: true as const };
        // 409 and 410: the room left the team or is gone, so there is nothing to tell.
        const heard = result !== null && (result.ok || result.status === 409 || result.status === 410);
        // If the rule changed while the room was being told, tell it again.
        if (heard && policyOf(room_id) === policy) {
          ctx.sql.run(`DELETE FROM pending_links WHERE room_id = ?`, room_id);
        } else {
          ctx.sql.run(`UPDATE pending_links SET tries = tries + 1 WHERE room_id = ?`, room_id);
        }
      }),
    );
    const left = ctx.sql.all<{ tries: number | null }>(`SELECT MIN(tries) AS tries FROM pending_links`)[0]?.tries;
    return left == null ? null : ctx.now() + Math.min(1000 * 2 ** left, 60 * 60 * 1000);
  },
};
