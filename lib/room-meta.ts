/** Client helpers for room password + TTL metadata (#24). */

import { loadEditSecret } from "@/lib/room-auth";
import { loadRoomAccess } from "@/lib/room-access";
import { askRoomServer, ROOM_REQUEST_TIMEOUT_MS } from "@/lib/room-request";
import { ROOM_HEADERS } from "@/lib/collab-contract";
import { passHeaders } from "@/lib/team/room-pass";

export type RoomMetaPublic = {
  roomId: string;
  requiresPassword: boolean;
  /** Guest ACL enabled — bare room id cannot write. */
  hasEditAcl?: boolean;
  /** Only the browser that made it may change its password and expiry. */
  hasOwner?: boolean;
  expiresAt: number | null;
  expired: boolean;
  createdAt?: number | null;
  /** Cloudflare public beta rejects "never"; Node still allows it. */
  ttlNeverAllowed?: boolean;
  /** Nobody made this room, and this server does not make it on opening. */
  noSuchRoom?: boolean;
  /** Set when the room belongs to a team. */
  teamId?: string | null;
};

export type RoomTtlPreset = "never" | "1h" | "24h" | "7d" | "30d";

export const ROOM_TTL_OPTIONS: Array<{ value: RoomTtlPreset; label: string }> = [
  { value: "never", label: "No expiry" },
  { value: "1h", label: "1 hour" },
  { value: "24h", label: "24 hours" },
  { value: "7d", label: "7 days" },
  { value: "30d", label: "30 days" },
];

export function roomTtlOptions(meta?: RoomMetaPublic | null): Array<{
  value: RoomTtlPreset;
  label: string;
}> {
  const hideNever =
    process.env.NEXT_PUBLIC_HIDE_TTL_NEVER === "1" ||
    meta?.ttlNeverAllowed === false;
  return hideNever
    ? ROOM_TTL_OPTIONS.filter((opt) => opt.value !== "never")
    : ROOM_TTL_OPTIONS;
}

function authStorageKey(roomId: string): string {
  return `vimtex:roomAuth:${roomId}`;
}

export function loadRoomAuthToken(roomId: string): string | null {
  if (typeof window === "undefined") return null;
  try {
    return sessionStorage.getItem(authStorageKey(roomId));
  } catch {
    return null;
  }
}

export function saveRoomAuthToken(roomId: string, token: string): void {
  if (typeof window === "undefined") return;
  try {
    sessionStorage.setItem(authStorageKey(roomId), token);
  } catch {
    // ignore
  }
}

export function clearRoomAuthToken(roomId: string): void {
  if (typeof window === "undefined") return;
  try {
    sessionStorage.removeItem(authStorageKey(roomId));
  } catch {
    // ignore
  }
}

/** The room service is down, over its limit or unreachable: not this room's fault. */
export class RoomServiceDownError extends Error {}

export async function fetchRoomMeta(roomId: string): Promise<RoomMetaPublic> {
  const res = await fetch(`/api/rooms/${encodeURIComponent(roomId)}/meta`, {
    signal: AbortSignal.timeout(ROOM_REQUEST_TIMEOUT_MS),
  }).catch(() => {
    throw new RoomServiceDownError("No answer from the room service");
  });
  if (res.status >= 500 || res.status === 429) {
    throw new RoomServiceDownError(`Room service error (${res.status})`);
  }
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { error?: string } | null;
    throw new Error(body?.error || `Failed to load room meta (${res.status})`);
  }
  return (await res.json()) as RoomMetaPublic;
}

export async function unlockRoom(
  roomId: string,
  password: string,
): Promise<string> {
  const res = await askRoomServer(`/api/rooms/${encodeURIComponent(roomId)}/unlock`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ password }),
  });
  const body = (await res.json().catch(() => null)) as {
    error?: string;
    authToken?: string | null;
  } | null;
  if (!res.ok) {
    throw new Error(body?.error || `Unlock failed (${res.status})`);
  }
  if (!body?.authToken) {
    throw new Error("Unlock response missing auth token");
  }
  saveRoomAuthToken(roomId, body.authToken);
  return body.authToken;
}

export async function patchRoomMeta(
  roomId: string,
  patch: {
    password?: string | null;
    clearPassword?: boolean;
    ttl?: RoomTtlPreset;
  },
): Promise<RoomMetaPublic & { authToken?: string }> {
  const headers: Record<string, string> = {
    "content-type": "application/json",
  };
  const edit = loadEditSecret(roomId);
  const auth = loadRoomAuthToken(roomId);
  const byPass = await passHeaders(roomId);
  const owner = loadRoomAccess(roomId)?.owner;
  if (owner) headers[ROOM_HEADERS.owner] = owner;
  if (byPass) Object.assign(headers, byPass);
  else {
    if (edit) headers[ROOM_HEADERS.edit] = edit;
    if (auth) headers[ROOM_HEADERS.auth] = auth;
  }
  const res = await fetch(`/api/rooms/${encodeURIComponent(roomId)}/meta`, {
    method: "PATCH",
    headers,
    body: JSON.stringify(patch),
  });
  const body = (await res.json().catch(() => null)) as
    | (RoomMetaPublic & { authToken?: string; error?: string })
    | null;
  if (!res.ok) {
    throw new Error(body?.error || `Failed to update room (${res.status})`);
  }
  if (body?.authToken) {
    saveRoomAuthToken(roomId, body.authToken);
  }
  if (patch.clearPassword) {
    clearRoomAuthToken(roomId);
  }
  return body as RoomMetaPublic & { authToken?: string };
}
