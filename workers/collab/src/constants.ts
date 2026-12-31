/**
 * Places in one room. People with edit access and view-only readers (view links
 * and embeds) are counted apart, so an audience can never lock editors out.
 */
export const MAX_EDITORS = 32;
export const MAX_READERS = 32;
export const MAX_MESSAGE_BYTES = 1_000_000;
// SQLite rows cap at 8 MB; leave headroom.
export const MAX_YJS_STATE_BYTES = 6_000_000;
export const MAX_SNAPSHOT_BYTES = 1_500_000;
export const MAX_UNPINNED_SNAPSHOTS = 50;
export const MAX_SNAPSHOTS_HARD_CAP = 100;
export const PERSIST_DEBOUNCE_MS = 2_000;
export const PERSIST_MAX_WAIT_MS = 10_000;
export const MESSAGE_RATE_WINDOW_MS = 2_000;
// Holding a key sends ~30 text and ~30 cursor updates a second.
export const MESSAGE_RATE_MAX = 300;
/** Out of MESSAGE_RATE_MAX. A browser asks for the whole note once, when it joins. */
export const WHOLE_NOTE_COST = 30;
/** A note of the largest size as JSON, where a backslash takes two characters. */
export const MAX_VERSION_BODY_BYTES = 10_000_000;
/** Settings, passwords and keys. */
export const MAX_BODY_BYTES = 16_000;
export const PUBLIC_BETA_TTL_MS = 30 * 24 * 60 * 60 * 1000;
export const AUTH_TTL_MS = 24 * 60 * 60 * 1000;
export const DEDUPE_WINDOW_MS = 5 * 60 * 1000;

/** Access changed: the page should ask its team for a new pass. */
export const CLOSE_AUTH = 4001;
export const CLOSE_EXPIRED = 4003;
/** The room got a new password: unlock it again. */
export const CLOSE_PASSWORD = 4004;
export const CLOSE_POLICY = 4008;
export const CLOSE_TOO_LARGE = 1009;
export const CLOSE_RATE = 4029;
export const CLOSE_OVERLOADED = 1013;

export const TOO_MANY_NEW_ROOMS = "Many rooms are being made right now. Try again in a minute.";

export const TOO_MANY_GUESSES = "Too many tries from your network. Wait a minute.";

/**
 * Who is asking. Cloudflare sets this address itself, so nobody can make one
 * up. Browsers make and unlock rooms here directly for that reason: through the
 * web app they would all arrive from Vercel's addresses. One home or phone
 * holds a whole /64 of IPv6 addresses, so those count as one.
 */
export function visitorOf(request: Request): string {
  const ip = request.headers.get("cf-connecting-ip")?.trim().toLowerCase() || "unknown";
  if (!ip.includes(":") || ip.includes(".")) return ip;
  const [head, tail] = ip.split("::");
  const start = head ? head.split(":") : [];
  const end = tail ? tail.split(":") : [];
  const zeros = tail === undefined ? [] : Array(Math.max(0, 8 - start.length - end.length)).fill("0");
  return [...start, ...zeros, ...end].slice(0, 4).map((part) => part.replace(/^0+(?=.)/, "")).join(":");
}

async function within(limiter: RateLimit | undefined, key: string): Promise<boolean> {
  return (await limiter?.limit({ key }))?.success ?? true;
}

/**
 * New rooms use up the free plan that every room shares. The visitor's own
 * limit comes first, so one script can't use up the count everyone shares.
 */
export async function roomMakingAllowed(env: Env, request: Request): Promise<boolean> {
  return (
    (await within(env.VISITOR_RATE_LIMITER, `make:${visitorOf(request)}`)) &&
    (await within(env.ROOM_RATE_LIMITER, "make"))
  );
}

/** Counted per visitor, so someone guessing can't keep the others out. */
export function unlockAllowed(env: Env, request: Request, roomId: string): Promise<boolean> {
  return within(env.VISITOR_RATE_LIMITER, `unlock:${roomId}:${visitorOf(request)}`);
}

/** Live connections. A refused one never reaches the room or its storage. */
export function joinAllowed(env: Env, request: Request): Promise<boolean> {
  return within(env.JOIN_RATE_LIMITER, visitorOf(request));
}

/** Where it broke, without the message, which could hold text from a note. */
export function whereFailed(err: unknown): { error: string; at: string } {
  if (!(err instanceof Error)) return { error: typeof err, at: "" };
  const at = (err.stack ?? "")
    .replace(err.message, "")
    .split("\n")
    .filter((line) => /^\s+at /.test(line));
  return { error: err.name, at: at.slice(0, 4).map((line) => line.trim()).join(" < ") };
}

export function logEvent(
  event: string,
  fields: Record<string, unknown> = {},
): void {
  const line = JSON.stringify({ event, ...fields });
  if ("error" in fields) console.error(line);
  else console.log(line);
}
