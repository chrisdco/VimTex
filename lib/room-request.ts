/** Long enough for a slow phone; without it a dead host leaves people waiting. */
export const ROOM_REQUEST_TIMEOUT_MS = 15_000;

/**
 * For what the room server limits per visitor. It goes there directly, because
 * through the site every visitor looks like the same few addresses. A site the
 * server does not know, such as a preview, goes the usual way.
 */
export async function askRoomServer(path: string, init: RequestInit): Promise<Response> {
  const server = process.env.NEXT_PUBLIC_COLLAB_WS_URL?.replace(/^ws/, "http");
  if (!server) return fetch(path, init);
  try {
    return await fetch(`${server}${path}`, init);
  } catch (err) {
    if (init.signal?.aborted) throw err;
    return fetch(path, init);
  }
}
