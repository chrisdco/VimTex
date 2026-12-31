import { roomApiPath } from "@/lib/collab-contract";

/**
 * Why a join was refused. Reading the checkpoint list needs the same
 * capability as joining. Only the Worker limits readers; Node never says full.
 */
export async function whyReaderRefused(
  roomId: string,
  /** What the join used: a view link or a team pass. */
  headers: Record<string, string>,
): Promise<"denied" | "locked" | "expired" | "full" | null> {
  const res = await fetch(roomApiPath(roomId, "/snapshots"), {
    headers,
  });
  if (res.status === 403) return "denied";
  if (res.status === 401) return "locked";
  if (res.status === 410) return "expired";
  const body = (await res.json().catch(() => null)) as {
    readersFull?: boolean;
  } | null;
  return body?.readersFull === true ? "full" : null;
}
