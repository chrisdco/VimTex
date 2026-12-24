import { AVATAR_BASE_URL } from "./avatars.ts";

/** Same limit as the name field. */
const MAX_NAME_CHARS = 32;
const FALLBACK_COLOR = "#a0c3ec";
const HEX_COLOR = /^#[0-9a-f]{3,8}$/i;

/**
 * Peers choose what they announce, view-only ones included. Colours go into a
 * style attribute in the editor and every browser in the room fetches the
 * avatar, so keep only the forms this app sends. Edits `state` in place.
 */
export function cleanAwarenessUser(state: unknown): void {
  const user = (state as { user?: unknown } | null | undefined)?.user;
  if (!user || typeof user !== "object") return;
  const u = user as Record<string, unknown>;
  if (typeof u.color !== "string" || !HEX_COLOR.test(u.color)) {
    u.color = FALLBACK_COLOR;
  }
  if (typeof u.colorLight !== "string" || !HEX_COLOR.test(u.colorLight)) {
    u.colorLight = `${FALLBACK_COLOR}33`;
  }
  u.name = typeof u.name === "string" ? u.name.slice(0, MAX_NAME_CHARS) : "";
  if (
    typeof u.avatarUrl !== "string" ||
    !u.avatarUrl.startsWith(AVATAR_BASE_URL)
  ) {
    u.avatarUrl = null;
  }
}
