import { linksWider, type LinkPolicy } from "../contract.ts";
import type { TeamContext } from "./types.ts";

/**
 * Call after a room was told what its links may do. While it was being told, the
 * team may have narrowed its rule or put the room in the trash. Then the room is told again.
 */
export function recheckLinks(ctx: TeamContext, roomId: string): void {
  const most = ctx.settings().maxLinkPolicy;
  const room = ctx.sql.all<{ link_policy: LinkPolicy }>(
    `SELECT link_policy FROM rooms WHERE id = ?`,
    roomId,
  )[0];
  if (!room) {
    ctx.sql.run(`UPDATE trash SET shut = 0, next_try = 0 WHERE room_id = ?`, roomId);
  } else if (linksWider(room.link_policy, most)) {
    ctx.sql.run(`UPDATE rooms SET link_policy = ? WHERE id = ?`, most, roomId);
    ctx.sql.run(`INSERT OR REPLACE INTO pending_links (room_id) VALUES (?)`, roomId);
  } else {
    return;
  }
  ctx.wakeAt(ctx.now());
}
