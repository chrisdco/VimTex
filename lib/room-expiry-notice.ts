/** When to tell people in a room that it is about to expire. */

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/** "soon" within 3 days, "last" within the final hour, else null. */
export function expiryStage(
  expiresAt: number | null | undefined,
  now: number,
): "soon" | "last" | null {
  if (expiresAt == null) return null;
  const left = expiresAt - now;
  if (left <= 0 || left > 3 * DAY) return null;
  return left <= HOUR ? "last" : "soon";
}

/** Hiding the notice lasts until the expiry changes or the last hour starts. */
export function expiryNoticeKey(
  roomId: string,
  expiresAt: number,
  stage: "soon" | "last",
): string {
  return `vimtex:expiryNoticeHidden:${roomId}:${expiresAt}:${stage}`;
}
