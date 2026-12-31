/**
 * Pure logic for "Your rooms" (/rooms): joins what this browser already knows
 * about rooms, and builds, checks and merges the "Move to another browser"
 * file. No storage and no network here; see room-library-storage.ts.
 */

import { ROOM_ID_PATTERN } from "./collab-contract.ts";
import { TEAM_ID_PATTERN } from "./team/contract.ts";

export type RoomLibraryEntry = {
  /** When this browser last opened the room (ms). */
  openedAt?: number;
  /** Title taken from the note when it was last open here. */
  title?: string;
  /** Private name, only ever kept in this browser. */
  name?: string;
  pinned?: boolean;
  /** Last known expiry (ms). null = the room does not expire. */
  expiresAt?: number | null;
  /** The team this browser last opened the room through. */
  team?: string;
};

export type RoomLibrary = Record<string, RoomLibraryEntry>;
/** `owner` lets this browser change the settings of a room it made. */
export type RoomKeys = { edit?: string; view?: string; owner?: string };
export type RoomKeyMap = Record<string, RoomKeys>;

export type RoomAccessKind = "edit" | "view" | "team" | "none";
export type RoomSort = "opened" | "title" | "expiry";

export type RoomRow = {
  id: string;
  /** Private name, else note title, else "Untitled room". */
  label: string;
  title: string | null;
  name: string | null;
  openedAt: number | null;
  access: RoomAccessKind;
  /** undefined = not known yet. */
  expiresAt: number | null | undefined;
  pinned: boolean;
  team: string | null;
};

export const MAX_ROOM_NAME = 80;
const MAX_TITLE = 200;
export const MAX_MOVE_FILE_BYTES = 1_000_000;
export const MAX_MOVE_ROOMS = 1000;
/** Tokens are minted as base64url on both backends. */
const KEY_PATTERN = /^[A-Za-z0-9_-]{8,256}$/;
const MOVE_FORMAT = "vimtex-rooms";
const MOVE_VERSION = 1;

/** The id is used as an object key, so names like "__proto__" are refused. */
export function isSafeRoomId(id: unknown): id is string {
  return (
    typeof id === "string" &&
    ROOM_ID_PATTERN.test(id) &&
    !(id in Object.prototype)
  );
}

/** One line, no control or text-direction characters, limited length. */
export function cleanText(value: string, max: number): string {
  return Array.from(
    value
      .replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, " ")
      .replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, "")
      .replace(/\s+/g, " ")
      .trim(),
  )
    .slice(0, max)
    .join("")
    .trim();
}

function isTime(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value > 0;
}

/** Tolerant reader for our own stored value: bad fields are dropped. */
export function normalizeLibrary(value: unknown): RoomLibrary {
  const out: RoomLibrary = {};
  if (!value || typeof value !== "object" || Array.isArray(value)) return out;
  for (const [id, raw] of Object.entries(value as Record<string, unknown>)) {
    if (!isSafeRoomId(id) || !raw || typeof raw !== "object") continue;
    const r = raw as Record<string, unknown>;
    const entry: RoomLibraryEntry = {};
    if (isTime(r.openedAt)) entry.openedAt = r.openedAt;
    if (typeof r.title === "string") {
      const title = cleanText(r.title, MAX_TITLE);
      if (title) entry.title = title;
    }
    if (typeof r.name === "string") {
      const name = cleanText(r.name, MAX_ROOM_NAME);
      if (name) entry.name = name;
    }
    if (r.pinned === true) entry.pinned = true;
    if (r.expiresAt === null || isTime(r.expiresAt)) {
      entry.expiresAt = r.expiresAt;
    }
    if (typeof r.team === "string" && TEAM_ID_PATTERN.test(r.team)) {
      entry.team = r.team;
    }
    out[id] = entry;
  }
  return out;
}

/** Every room this browser knows, from all three local sources. */
export function buildRoomRows(input: {
  library: RoomLibrary;
  recent: readonly { id: string; at: number }[];
  keys: RoomKeyMap;
}): RoomRow[] {
  const recentAt = new Map(input.recent.map((r) => [r.id, r.at]));
  const ids = new Set(
    [
      ...Object.keys(input.library),
      ...recentAt.keys(),
      ...Object.keys(input.keys),
    ].filter(isSafeRoomId),
  );
  return Array.from(ids, (id) => {
    const entry = input.library[id] ?? {};
    const keys = input.keys[id];
    const openedAt = Math.max(entry.openedAt ?? 0, recentAt.get(id) ?? 0);
    return {
      id,
      label: entry.name ?? entry.title ?? "Untitled room",
      title: entry.title ?? null,
      name: entry.name ?? null,
      openedAt: openedAt || null,
      access: entry.team ? "team" : keys?.edit ? "edit" : keys?.view ? "view" : "none",
      expiresAt: entry.expiresAt,
      pinned: entry.pinned === true,
      team: entry.team ?? null,
    };
  });
}

export function filterRoomRows(rows: RoomRow[], query: string): RoomRow[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return rows;
  return rows.filter((row) => {
    const text = [row.name, row.title, row.id, accessLabel(row.access)]
      .join(" ")
      .toLowerCase();
    return words.every((word) => text.includes(word));
  });
}

/** Pinned rooms always come first; ties fall back to last opened, then id. */
export function sortRoomRows(rows: RoomRow[], sort: RoomSort): RoomRow[] {
  const opened = (a: RoomRow, b: RoomRow) =>
    (b.openedAt ?? 0) - (a.openedAt ?? 0);
  const expiry = (row: RoomRow) =>
    typeof row.expiresAt === "number" ? row.expiresAt : Infinity;
  return [...rows].sort((a, b) => {
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
    let order = 0;
    if (sort === "title") {
      order = a.label.localeCompare(b.label, undefined, {
        sensitivity: "base",
        numeric: true,
      });
    } else if (sort === "expiry") {
      const [x, y] = [expiry(a), expiry(b)];
      order = x === y ? 0 : x - y;
    }
    return order || opened(a, b) || a.id.localeCompare(b.id);
  });
}

export function accessLabel(access: RoomAccessKind): string {
  if (access === "edit") return "Can edit";
  if (access === "view") return "View only";
  if (access === "team") return "Through a team";
  return "No key";
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

function count(n: number, unit: string): string {
  return `${n} ${unit}${n === 1 ? "" : "s"}`;
}

function span(ms: number): string {
  if (ms < HOUR) return count(Math.max(1, Math.floor(ms / MINUTE)), "minute");
  if (ms < DAY) return count(Math.floor(ms / HOUR), "hour");
  return count(Math.floor(ms / DAY), "day");
}

export function openedLabel(at: number | null, now: number): string {
  if (at == null) return "Not opened yet";
  const ago = now - at;
  if (ago < MINUTE) return "Just now";
  if (ago < 30 * DAY) return `${span(ago)} ago`;
  return new Date(at).toLocaleDateString(undefined, {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

export function expiryLabel(
  expiresAt: number | null | undefined,
  now: number,
): { text: string; tone: "normal" | "soon" | "past" } {
  if (expiresAt === undefined) {
    return { text: "Expiry not known", tone: "normal" };
  }
  if (expiresAt === null) return { text: "No expiry", tone: "normal" };
  const left = expiresAt - now;
  // Someone else may have extended it since, so this is not stated as fact.
  if (left <= 0) return { text: "Probably expired", tone: "past" };
  return {
    text: `Expires in ${span(left)}`,
    tone: left < 3 * DAY ? "soon" : "normal",
  };
}

/** Quote for CSV, and stop a shared note's title running as a formula. */
function csvCell(value: string): string {
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return `"${safe.replace(/"/g, '""')}"`;
}

/** A plain list to keep or share. It never holds keys. */
export function roomsToCsv(rows: readonly RoomRow[]): string {
  const date = (at: number | null | undefined) =>
    at ? new Date(at).toISOString() : "";
  const lines = rows.map((row) =>
    [
      row.title ?? "",
      row.name ?? "",
      row.id,
      accessLabel(row.access),
      date(row.openedAt),
      row.expiresAt === null ? "never" : date(row.expiresAt),
    ]
      .map(csvCell)
      .join(","),
  );
  return ["Title,Private name,Room,Access,Last opened,Expires", ...lines, ""].join(
    "\r\n",
  );
}

export type MoveRoom = { id: string } & RoomLibraryEntry & RoomKeys;
export type MoveFile = {
  format: typeof MOVE_FORMAT;
  version: typeof MOVE_VERSION;
  exportedAt: number;
  /** The site these rooms live on. */
  origin: string;
  rooms: MoveRoom[];
};

export function buildMoveFile(input: {
  rows: readonly RoomRow[];
  keys: RoomKeyMap;
  origin: string;
  now: number;
}): MoveFile {
  return {
    format: MOVE_FORMAT,
    version: MOVE_VERSION,
    exportedAt: input.now,
    origin: input.origin,
    rooms: input.rows.map((row) => {
      const keys = input.keys[row.id];
      return {
        id: row.id,
        ...(row.title ? { title: row.title } : {}),
        ...(row.name ? { name: row.name } : {}),
        ...(row.pinned ? { pinned: true } : {}),
        ...(row.openedAt ? { openedAt: row.openedAt } : {}),
        ...(row.expiresAt !== undefined ? { expiresAt: row.expiresAt } : {}),
        ...(keys?.edit ? { edit: keys.edit } : {}),
        ...(keys?.view ? { view: keys.view } : {}),
        ...(keys?.owner ? { owner: keys.owner } : {}),
      };
    }),
  };
}

export type MoveParseResult =
  | { ok: true; file: MoveFile }
  | { ok: false; error: string };

const FILE_FIELDS = new Set([
  "format",
  "version",
  "exportedAt",
  "origin",
  "rooms",
]);
const ROOM_FIELDS = new Set([
  "id",
  "title",
  "name",
  "pinned",
  "openedAt",
  "expiresAt",
  "edit",
  "view",
  "owner",
]);

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function roomProblem(raw: unknown): string | null {
  if (!isPlainObject(raw)) return "is not a room";
  if (Object.keys(raw).some((key) => !ROOM_FIELDS.has(key))) {
    return "has a field VimTex does not use";
  }
  if (!isSafeRoomId(raw.id)) return "has a room id that is not valid";
  for (const [field, words] of [
    ["edit", "an edit"],
    ["view", "a view"],
    ["owner", "an owner"],
  ] as const) {
    const key = raw[field];
    if (key === undefined) continue;
    if (typeof key !== "string" || !KEY_PATTERN.test(key)) {
      return `has ${words} key that is not valid`;
    }
  }
  for (const [field, max] of [
    ["title", MAX_TITLE],
    ["name", MAX_ROOM_NAME],
  ] as const) {
    const text = raw[field];
    if (text === undefined) continue;
    if (typeof text !== "string" || Array.from(text).length > max) {
      return `has a ${field} that is not valid`;
    }
  }
  if (raw.pinned !== undefined && typeof raw.pinned !== "boolean") {
    return "has a pin that is not valid";
  }
  if (raw.openedAt !== undefined && !isTime(raw.openedAt)) {
    return "has a date that is not valid";
  }
  if (
    raw.expiresAt !== undefined &&
    raw.expiresAt !== null &&
    !isTime(raw.expiresAt)
  ) {
    return "has an expiry that is not valid";
  }
  return null;
}

/** All or nothing: one bad room refuses the whole file. */
export function parseMoveFile(text: string, now: number): MoveParseResult {
  const fail = (error: string): MoveParseResult => ({ ok: false, error });
  if (text.length > MAX_MOVE_FILE_BYTES) return fail("This file is too large.");
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return fail("This is not a VimTex rooms file.");
  }
  if (!isPlainObject(data) || data.format !== MOVE_FORMAT) {
    return fail("This is not a VimTex rooms file.");
  }
  if (data.version !== MOVE_VERSION) {
    return fail("This file was made by a different version of VimTex.");
  }
  if (Object.keys(data).some((key) => !FILE_FIELDS.has(key))) {
    return fail("This file has a field VimTex does not use.");
  }
  if (!isTime(data.exportedAt)) return fail("The date in this file is not valid.");
  let origin: string;
  try {
    const url = new URL(String(data.origin));
    if (!/^https?:$/.test(url.protocol) || url.origin !== data.origin) {
      throw new Error("origin");
    }
    origin = url.origin;
  } catch {
    return fail("The site address in this file is not valid.");
  }
  if (!Array.isArray(data.rooms)) return fail("This file has no room list.");
  if (data.rooms.length === 0) return fail("This file has no rooms in it.");
  if (data.rooms.length > MAX_MOVE_ROOMS) {
    return fail(`This file has more than ${MAX_MOVE_ROOMS} rooms.`);
  }
  const seen = new Set<string>();
  const rooms: MoveRoom[] = [];
  for (const [index, raw] of data.rooms.entries()) {
    const problem = roomProblem(raw);
    if (problem) return fail(`Room ${index + 1} in this file ${problem}.`);
    const room = raw as MoveRoom;
    if (seen.has(room.id)) {
      return fail(`Room ${index + 1} in this file is there twice.`);
    }
    seen.add(room.id);
    const entry = normalizeLibrary({ [room.id]: room })[room.id]!;
    if (entry.openedAt) entry.openedAt = Math.min(entry.openedAt, now);
    rooms.push({
      id: room.id,
      ...entry,
      ...(room.edit ? { edit: room.edit } : {}),
      ...(room.view ? { view: room.view } : {}),
      ...(room.owner ? { owner: room.owner } : {}),
    });
  }
  return {
    ok: true,
    file: {
      format: MOVE_FORMAT,
      version: MOVE_VERSION,
      exportedAt: data.exportedAt,
      origin,
      rooms,
    },
  };
}

export type MergeResult = {
  library: RoomLibrary;
  keys: RoomKeyMap;
  added: string[];
  updated: string[];
  unchanged: string[];
  /** Rooms where the file has a different key. The one here is kept. */
  conflicts: string[];
  /** View-only here, edit key in the file. Not taken: see mergeMoveFile. */
  keptViewOnly: string[];
};

/**
 * Merge a checked file into this browser. The file only fills gaps: whatever
 * is already known here stays, so a bad file cannot relabel a room, make it
 * look expired or lock anyone out of it. Opening a room refreshes its title
 * and expiry anyway.
 *
 * The editor prefers an edit key over a view key. An edit key that does not
 * work would therefore break a room that opens today, and there is no way to
 * tell without asking the server, so a view-only room stays view-only.
 */
export function mergeMoveFile(
  current: { library: RoomLibrary; keys: RoomKeyMap; known: ReadonlySet<string> },
  file: MoveFile,
): MergeResult {
  const result: MergeResult = {
    library: { ...current.library },
    keys: { ...current.keys },
    added: [],
    updated: [],
    unchanged: [],
    conflicts: [],
    keptViewOnly: [],
  };
  for (const room of file.rooms) {
    const mine = current.library[room.id] ?? {};
    const myKeys = current.keys[room.id] ?? {};

    const entry: RoomLibraryEntry = {};
    const openedAt = mine.openedAt ?? room.openedAt;
    if (openedAt) entry.openedAt = openedAt;
    const title = mine.title ?? room.title;
    if (title) entry.title = title;
    const name = mine.name ?? room.name;
    if (name) entry.name = name;
    if (mine.pinned || room.pinned) entry.pinned = true;
    const expiresAt =
      mine.expiresAt !== undefined ? mine.expiresAt : room.expiresAt;
    if (expiresAt !== undefined) entry.expiresAt = expiresAt;
    if (mine.team) entry.team = mine.team;

    const viewOnlyHere = Boolean(myKeys.view && !myKeys.edit);
    if (viewOnlyHere && room.edit) result.keptViewOnly.push(room.id);
    const edit = myKeys.edit ?? (viewOnlyHere ? undefined : room.edit);
    const view = myKeys.view ?? room.view;
    const owner = myKeys.owner ?? (edit ? room.owner : undefined);
    const keys: RoomKeys = {
      ...(edit ? { edit } : {}),
      ...(view ? { view } : {}),
      ...(owner ? { owner } : {}),
    };
    if (
      (room.edit && myKeys.edit && room.edit !== myKeys.edit) ||
      (room.view && myKeys.view && room.view !== myKeys.view)
    ) {
      result.conflicts.push(room.id);
    }

    const same =
      entry.openedAt === mine.openedAt &&
      entry.title === mine.title &&
      entry.name === mine.name &&
      Boolean(entry.pinned) === Boolean(mine.pinned) &&
      entry.expiresAt === mine.expiresAt &&
      keys.edit === myKeys.edit &&
      keys.view === myKeys.view &&
      keys.owner === myKeys.owner;
    if (!current.known.has(room.id)) result.added.push(room.id);
    else if (same) result.unchanged.push(room.id);
    else result.updated.push(room.id);

    result.library[room.id] = entry;
    if (keys.edit || keys.view) result.keys[room.id] = keys;
  }
  return result;
}
