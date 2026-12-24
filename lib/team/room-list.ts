/** Search, filter and sort for the team room list. Pure. */
import type { TeamRoom } from "./contract.ts";
import { day } from "./words.ts";

export type TeamRoomSort = "opened" | "changed" | "added" | "title";

/** Every word must appear in the title, the name of who added it, or a date as shown. */
export function findRooms(
  rooms: readonly TeamRoom[],
  opts: { query: string; addedBy: string; sort: TeamRoomSort },
): TeamRoom[] {
  const words = opts.query.toLowerCase().split(/\s+/).filter(Boolean);
  const opened = (room: TeamRoom) => room.openedAt ?? room.addedAt;
  return rooms
    .filter((room) => {
      if (opts.addedBy && room.addedBy !== opts.addedBy) return false;
      if (words.length === 0) return true;
      const text = [room.title, room.addedByName, day(room.addedAt), room.openedAt ? day(room.openedAt) : ""]
        .join(" ")
        .toLowerCase();
      return words.every((word) => text.includes(word));
    })
    .sort((a, b) => {
      if (opts.sort === "title") {
        const order = a.title.localeCompare(b.title, undefined, { sensitivity: "base", numeric: true });
        if (order) return order;
      }
      if (opts.sort === "added" && a.addedAt !== b.addedAt) return b.addedAt - a.addedAt;
      if (opts.sort === "changed") {
        const order = (b.changedAt ?? b.addedAt) - (a.changedAt ?? a.addedAt);
        if (order) return order;
      }
      return opened(b) - opened(a) || a.id.localeCompare(b.id);
    });
}
