/** JSON shapes and waiting times for usage, export, trash and deletion. Shared by server and browser. */
import type { Stroke } from "../sketch.ts";
import type { RoomVersion } from "./server/types.ts";
import type { LimitKey } from "./plans.ts";

const DAY = 24 * 60 * 60 * 1000;
export const TRASH_MS = 30 * DAY;
export const TEAM_DELETE_WAIT_MS = 7 * DAY;
/** How long the log warns before the rule moves a room to trash. */
export const RETENTION_WARNING_MS = 14 * DAY;
export const RETENTION_DAYS = [90, 180, 365, 730] as const;

export type DayCounts = { day: string; roomsOpened: number; peopleActive: number; exports: number };

export type TeamUsage = {
  limits: { key: LimitKey; used: number; max: number | null }[];
  /** When a room was last measured. Storage is a stored number; the rest is counted now. */
  measuredAt: number | null;
  /** Rooms not measured yet. */
  waiting: number;
  largest: { id: string; title: string; bytes: number }[];
  /** Newest first. */
  days: DayCounts[];
};

/** One room whose note holds the words, with the line around the first match. */
export type NoteHit = {
  id: string;
  title: string;
  before: string;
  match: string;
  after: string;
  /** When the note was read. What was written since is not found yet. */
  readAt: number;
};

export type NoteSearch = {
  hits: NoteHit[];
  /** Matching rooms that are not in `hits`. */
  more: number;
  /** Rooms this person can open that were never read yet. */
  waiting: number;
};

export type TrashedRoom = {
  id: string;
  title: string;
  byName: string;
  trashedAt: number;
  /** When its text and versions are removed for good. */
  goneAt: number;
};

export type TeamDeletion = { byName: string; askedAt: number; dueAt: number };

export type RetentionRoom = {
  id: string;
  title: string;
  usedAt: number;
  /** The earliest it would move to trash. */
  movesAt: number;
};
export type Retention = {
  /** null when the rule is off. */
  days: number | null;
  /** What a rule of the asked length would touch, soonest first. */
  touches: RetentionRoom[];
  kept: { id: string; title: string }[];
  /** This server also removes rooms by itself when nobody opens them. */
  serverExpires: boolean;
};

export type ExportedRoom = {
  id: string;
  title: string;
  inTrash: boolean;
  /** null when the room could not be read; `problem` says why. */
  text: string | null;
  /** The drawings in the text, by ID. A server from before drawings sends none. */
  sketches?: Record<string, Stroke[]>;
  problem: string | null;
  versions: RoomVersion[];
};
export type ExportPage = { rooms: ExportedRoom[]; next: string | null };
export type ExportStart = {
  team: string;
  rooms: number;
  /** File name to JSON value: people, settings and what other features add. */
  files: Record<string, unknown>;
};
