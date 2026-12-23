import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * A team pass lets one member into one room for a few minutes. The team signs
 * it; the room checks the signature without calling the team, so opening a room
 * does not wait on a second server. scripts/y-ws/room-auth.js holds the same
 * check for the Node server; pass.test.mjs keeps the two in step.
 */
export type PassClaims = {
  /** Team, room and member ids. */
  t: string;
  r: string;
  m: string;
  /** Member name, for history. */
  n: string;
  /** What the member may do. */
  a: "view" | "edit";
  /** Issued and expiry times, ms. */
  i: number;
  e: number;
};

function sign(body: string, secret: string): string {
  return createHmac("sha256", secret)
    .update(`team-pass:${body}`, "utf8")
    .digest("base64url");
}

export function signPass(claims: PassClaims, secret: string): string {
  const body = Buffer.from(JSON.stringify(claims), "utf8").toString("base64url");
  return `${body}.${sign(body, secret)}`;
}

/** The claims, if the pass is genuine, for this room, and still valid. */
export function verifyPass(
  roomId: string,
  pass: string | null | undefined,
  secret: string,
  now = Date.now(),
): PassClaims | null {
  const [body, sig, extra] = (pass ?? "").split(".");
  if (!body || !sig || extra !== undefined) return null;
  const want = Buffer.from(sign(body, secret));
  const got = Buffer.from(sig);
  if (want.length !== got.length || !timingSafeEqual(want, got)) return null;
  try {
    const c = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as PassClaims;
    return c.r === roomId && c.e > now ? c : null;
  } catch {
    return null;
  }
}
