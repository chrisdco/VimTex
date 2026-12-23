import { MAX_EDITORS, MAX_READERS } from "./constants.ts";
import type { SocketRole } from "./yjs-protocol.ts";

/** What the room needs from a socket; the role is the one the server verified. */
type SeatedSocket = {
  readyState: number;
  deserializeAttachment(): unknown;
};

const OPEN = 1;

/**
 * Counted from the live sockets each time, so nothing is stored and the count
 * is right after the room wakes from hibernation. Closing sockets hold no place.
 */
export function countPlaces(sockets: readonly SeatedSocket[]): {
  editors: number;
  readers: number;
} {
  let editors = 0;
  let readers = 0;
  for (const socket of sockets) {
    if (socket.readyState !== OPEN) continue;
    const role = (socket.deserializeAttachment() as { role?: SocketRole } | null)
      ?.role;
    if (role === "view") readers += 1;
    else editors += 1;
  }
  return { editors, readers };
}

/** Readers and editors have separate places, so neither can use up the other's. */
export function hasPlace(
  role: SocketRole,
  sockets: readonly SeatedSocket[],
): boolean {
  const { editors, readers } = countPlaces(sockets);
  return role === "view" ? readers < MAX_READERS : editors < MAX_EDITORS;
}
