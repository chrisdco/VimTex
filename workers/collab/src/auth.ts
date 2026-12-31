import {
  createHmac,
  createHash,
  randomBytes,
  scryptSync,
  timingSafeEqual,
} from "node:crypto";
import { verifyPass } from "../../../lib/team/pass.ts";
import { AUTH_TTL_MS } from "./constants.ts";

export function requireRoomSecret(env: Env): string {
  const secret = env.ROOM_SECRET?.trim();
  if (!secret) {
    throw new Error("ROOM_SECRET is required");
  }
  return secret;
}

export function createViewToken(roomId: string, secret: string, epoch = 0): string {
  return createHmac("sha256", secret)
    .update(epoch ? `ro:${roomId}:${epoch}` : `ro:${roomId}`, "utf8")
    .digest("base64url")
    .slice(0, 22);
}

export function verifyViewToken(
  roomId: string,
  token: string | null | undefined,
  secret: string,
  epoch = 0,
): boolean {
  if (!token) return false;
  const expected = createViewToken(roomId, secret, epoch);
  return timingEqual(token, expected);
}

export function createEditSecret(): string {
  return randomBytes(24).toString("base64url");
}

export function hashEditSecret(secret: string): string {
  return `sha256:${createHash("sha256").update(secret, "utf8").digest("hex")}`;
}

export function verifyEditSecret(
  presented: string | null | undefined,
  stored: string | null | undefined,
): boolean {
  if (!presented || !stored) return false;
  if (stored.startsWith("sha256:")) {
    const actual = hashEditSecret(presented);
    return timingEqual(actual, stored);
  }
  return timingEqual(presented, stored);
}

/** Tied to the stored password, so a new password ends the tokens given for the old one. */
function signAuth(roomId: string, expiresAt: number, passwordHash: string, secret: string): string {
  return createHmac("sha256", secret)
    .update(`auth:${roomId}:${expiresAt}:${passwordHash}`, "utf8")
    .digest("base64url")
    .slice(0, 22);
}

export function createAuthToken(
  roomId: string,
  secret: string,
  passwordHash: string,
  ttlMs = AUTH_TTL_MS,
): string {
  const expiresAt = Date.now() + Math.max(60_000, ttlMs);
  const sig = signAuth(roomId, expiresAt, passwordHash, secret);
  return `${expiresAt}.${sig}`;
}

export function verifyAuthToken(
  roomId: string,
  token: string | null | undefined,
  secret: string,
  passwordHash: string,
): boolean {
  if (!token) return false;
  const parts = token.split(".");
  if (parts.length !== 2) return false;
  const expiresAt = Number(parts[0]);
  const sig = parts[1];
  if (!Number.isFinite(expiresAt) || expiresAt < Date.now() || !sig) {
    return false;
  }
  const expected = signAuth(roomId, expiresAt, passwordHash, secret);
  return timingEqual(sig, expected);
}

export function hashPassword(password: string): string {
  const salt = randomBytes(16);
  const hash = scryptSync(password, salt, 32);
  return `${salt.toString("hex")}:${hash.toString("hex")}`;
}

export function verifyPassword(
  password: string,
  stored: string | null | undefined,
): boolean {
  if (!password || !stored) return false;
  const [saltHex, hashHex] = stored.split(":");
  if (!saltHex || !hashHex) return false;
  try {
    const salt = Buffer.from(saltHex, "hex");
    const expected = Buffer.from(hashHex, "hex");
    const actual = scryptSync(password, salt, expected.length);
    if (actual.length !== expected.length) return false;
    return timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}

export type RoomCredentials = {
  edit?: string;
  view?: string;
  auth?: string;
  pass?: string;
  /** Kept by the browser that made the room, never part of a link. */
  owner?: string;
};

export function parseCredentials(req: Request, url?: URL): RoomCredentials {
  const headers = req.headers;
  const search = url?.searchParams;
  return {
    edit:
      headers.get("x-vimtex-edit")?.trim() ||
      search?.get("edit")?.trim() ||
      undefined,
    view:
      headers.get("x-vimtex-view")?.trim() ||
      search?.get("view")?.trim() ||
      undefined,
    auth:
      headers.get("x-vimtex-auth")?.trim() ||
      search?.get("auth")?.trim() ||
      undefined,
    pass:
      headers.get("x-vimtex-pass")?.trim() ||
      search?.get("pass")?.trim() ||
      undefined,
    owner: headers.get("x-vimtex-owner")?.trim() || undefined,
  };
}

export type AuthResult =
  | {
      ok: true;
      role: "edit" | "view" | "legacy";
      /** The team member, when they came with a pass. */
      member?: { id: string; name: string };
    }
  | { ok: false; status: number; error: string };

export function authorizeRoom(
  roomId: string,
  creds: RoomCredentials,
  meta: {
    expired: boolean;
    passwordHash: string | null;
    editSecretHash: string | null;
    editSecretLegacy: string | null;
    teamId?: string | null;
    linkPolicy?: "off" | "view" | "edit";
    linkEpoch?: number;
    /** Passes issued to a member up to this time are refused. */
    passFloor?: (memberId: string) => number;
  },
  secret: string,
  mode: "read" | "write" | "ws",
): AuthResult {
  if (meta.expired) {
    return { ok: false, status: 410, error: "This room has expired." };
  }
  if (meta.teamId && creds.pass) {
    // The team already knows who this is, so the room password is not asked.
    const pass = verifyPass(roomId, creds.pass, secret);
    if (!pass || pass.t !== meta.teamId || pass.i <= (meta.passFloor?.(pass.m) ?? 0)) {
      return { ok: false, status: 401, error: "This team pass is no longer valid." };
    }
    if (mode === "write" && pass.a !== "edit") {
      return { ok: false, status: 403, error: "You can read this room, not edit it." };
    }
    return { ok: true, role: pass.a, member: { id: pass.m, name: pass.n } };
  }
  if (meta.passwordHash && !verifyAuthToken(roomId, creds.auth, secret, meta.passwordHash)) {
    return { ok: false, status: 401, error: "Room password required." };
  }
  const stored = meta.editSecretHash || meta.editSecretLegacy;
  if (!stored) {
    // Worker rooms are always claimed through POST /capabilities first. An
    // unclaimed id would otherwise be an open room that never expires.
    return {
      ok: false,
      status: 403,
      error: "This room has not been created yet. Open it from the app.",
    };
  }
  const links = meta.teamId ? (meta.linkPolicy ?? "off") : "edit";
  if (links === "edit" && verifyEditSecret(creds.edit, stored)) {
    return { ok: true, role: "edit" };
  }
  if (
    links !== "off" &&
    mode !== "write" &&
    verifyViewToken(roomId, creds.view, secret, meta.linkEpoch)
  ) {
    return { ok: true, role: "view" };
  }
  if (meta.teamId && links !== "edit") {
    return { ok: false, status: 403, error: "This room belongs to a team. Sign in to the team to open it." };
  }
  return {
    ok: false,
    status: 403,
    error:
      mode === "write"
        ? "Edit capability required."
        : "View or edit capability required.",
  };
}

export type SnapshotAuthor = { name?: string; clientId?: number; memberId?: string };

const MAX_AUTHOR = 80;

/** Who a new version is by. A member's name comes from their signed pass, never from the request. */
export function snapshotAuthor(auth: AuthResult, typed?: SnapshotAuthor): SnapshotAuthor | undefined {
  if (auth.ok && auth.member) return { name: auth.member.name, memberId: auth.member.id };
  if (!typed) return undefined;
  return {
    name: typeof typed.name === "string" ? typed.name.slice(0, MAX_AUTHOR) : undefined,
    clientId: Number.isSafeInteger(typed.clientId) ? typed.clientId : undefined,
  };
}

function timingEqual(a: string, b: string): boolean {
  try {
    const left = Buffer.from(a);
    const right = Buffer.from(b);
    if (left.length !== right.length) return false;
    return timingSafeEqual(left, right);
  } catch {
    return false;
  }
}
