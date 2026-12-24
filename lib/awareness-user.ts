import { AVATAR_BASE_URL } from "./avatars.ts";

/** Same limit as the name field. */
const MAX_NAME_CHARS = 32;
const FALLBACK_COLOR = "#a0c3ec";
const HEX_COLOR = /^#[0-9a-f]{3,8}$/i;

const isCount = (n: unknown) => Number.isSafeInteger(n) && (n as number) >= 0;

/** A place in the note as the editor writes it: before a character, or at the end. */
function isPlace(place: unknown): boolean {
  const p = place as { item?: unknown; tname?: unknown } | null | undefined;
  if (!p || typeof p !== "object") return false;
  if (p.item === null) return p.tname === "codemirror";
  const id = p.item as { client?: unknown; clock?: unknown } | undefined;
  return isCount(id?.client) && isCount(id?.clock);
}

/**
 * Peers choose what they announce, view-only ones included. Colours go into a
 * style attribute in the editor and every browser in the room fetches the
 * avatar, so keep only the forms this app sends. A cursor in any other form
 * throws in the editor, which then stops drawing everyone's. Edits `state` in place.
 */
export function cleanAwarenessUser(state: unknown): void {
  const at = state as { cursor?: { anchor?: unknown; head?: unknown } | null } | null | undefined;
  if (at?.cursor && !(isPlace(at.cursor.anchor) && isPlace(at.cursor.head))) at.cursor = null;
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
