import { ROOM_HEADERS, roomApiPath } from "@/lib/collab-contract";

/**
 * Why a view-only join was refused. Reading the checkpoint list needs the same
 * capability as joining. Only the Worker limits readers; Node never says full.
 */
export async function whyReaderRefused(
  roomId: string,
  viewToken: string,
): Promise<"denied" | "full" | null> {
  const res = await fetch(roomApiPath(roomId, "/snapshots"), {
    headers: { [ROOM_HEADERS.view]: viewToken },
  });
  if (res.status === 403) return "denied";
  const body = (await res.json().catch(() => null)) as {
    readersFull?: boolean;
  } | null;
  return body?.readersFull === true ? "full" : null;
}
