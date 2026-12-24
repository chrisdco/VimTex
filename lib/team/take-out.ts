import { ROOM_HEADERS } from "@/lib/collab-contract";
import { loadRoomAccess, saveRoomAccess } from "@/lib/room-access";
import { updateRoomEntry } from "@/lib/room-library-storage";
import { listRoomSnapshots } from "@/lib/room-snapshots";
import { teamFetch, TeamRequestError } from "./client";

/** Keys of tries whose answer never came. The room may have taken them. */
const asked = new Map<string, string>();

function newKey(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(24));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_");
}

/**
 * Takes a room out of its team and returns its new edit key, the only way into
 * it from then on. The key is made and saved here first: if the server's answer
 * is lost, or the page is closed before anyone copies the link, it still works.
 */
export async function takeRoomOut(teamId: string, room: { id: string; title: string }): Promise<string> {
  const before = loadRoomAccess(room.id)?.edit ?? "";
  let edit = asked.get(room.id) ?? newKey();
  asked.set(room.id, edit);
  saveRoomAccess(room.id, { edit });
  try {
    const answer = await teamFetch<{ edit: string }>(teamId, `/rooms/${room.id}`, {
      method: "DELETE",
      headers: { [ROOM_HEADERS.edit]: edit },
    });
    edit = answer.edit;
  } catch (err) {
    const opens = await listRoomSnapshots(room.id, { editSecret: edit }, { limit: 1 }).then(
      () => true,
      () => false,
    );
    if (!opens) {
      // Without a clear no, the room may have taken the key, so it stays saved.
      if (err instanceof TeamRequestError && err.status < 500) {
        saveRoomAccess(room.id, { edit: before });
      }
      throw err;
    }
  }
  asked.delete(room.id);
  saveRoomAccess(room.id, { edit });
  updateRoomEntry(room.id, { title: room.title, team: undefined });
  return edit;
}
