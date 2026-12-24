/** Paths, limits and JSON shapes of the team API, shared by server and browser. */
import type { RoomAccess, TeamRole } from "./policy.ts";

export const TEAM_ID_PATTERN = /^t[a-f0-9]{20}$/;
export const TEAM_API = "/api/teams";
/**
 * Every changing request must carry this. A page on another site cannot add it
 * without a preflight, which the API never approves.
 */
export const TEAM_HEADER = "x-vimtex-team";
export const TEAM_COOKIE = "vimtex_team";
/** Header and WebSocket query key for a team pass. */
export const PASS_HEADER = "x-vimtex-pass";
export const PASS_PARAM = "pass";

export const PASS_TTL_MS = 5 * 60 * 1000;
export const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
/** A login closed at the team's own sign-in service loses access within this time. */
export const SSO_SESSION_TTL_MS = 24 * 60 * 60 * 1000;
export const INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
export const SIGN_IN_LINK_TTL_MS = 15 * 60 * 1000;

/** Lives an API token can be given. */
export const TOKEN_DAYS = [7, 30, 90, 365] as const;

/** What people holding a plain room link can still do in a team room. Least first. */
export const LINK_POLICIES = ["off", "view", "edit"] as const;
export type LinkPolicy = (typeof LINK_POLICIES)[number];

export function linksWider(a: LinkPolicy, b: LinkPolicy): boolean {
  return LINK_POLICIES.indexOf(a) > LINK_POLICIES.indexOf(b);
}

export type TeamSettings = {
  membersCanInvite: boolean;
  membersCanAddRooms: boolean;
  /** Link policy given to a room when it joins the team. */
  defaultLinkPolicy: LinkPolicy;
  /** The most a room's link policy may allow. */
  maxLinkPolicy: LinkPolicy;
  /** What members can do in a room unless the room says otherwise. */
  defaultRoomAccess: RoomAccess;
  /** The longest life a new API token may have. */
  tokenMaxDays: (typeof TOKEN_DAYS)[number];
  /** Whether AI tools may read rooms through /mcp, with a token. */
  mcp: boolean;
};

export const DEFAULT_TEAM_SETTINGS: TeamSettings = {
  membersCanInvite: true,
  membersCanAddRooms: true,
  defaultLinkPolicy: "off",
  maxLinkPolicy: "edit",
  defaultRoomAccess: "edit",
  tokenMaxDays: 365,
  mcp: false,
};

export type TeamMember = {
  id: string;
  name: string;
  role: TeamRole;
  joinedAt: number;
  lastSeenAt: number | null;
  /** When a guest's access ends. Null: no end. */
  endsAt: number | null;
};

export type TeamInfo = {
  id: string;
  name: string;
  createdAt: number;
  settings: TeamSettings;
  me: TeamMember;
};

export type TeamInvite = {
  id: string;
  role: TeamRole;
  note: string;
  createdBy: string;
  createdAt: number;
  expiresAt: number;
  maxUses: number;
  uses: number;
  /** When access ends for guests who join with it. Null: no end. */
  guestUntil: number | null;
};

export type TeamRoom = {
  id: string;
  title: string;
  defaultAccess: RoomAccess;
  linkPolicy: LinkPolicy;
  /** What the person asking can do here. */
  access: RoomAccess;
  addedBy: string;
  /** Kept here because guests have no list of people, and people leave. */
  addedByName: string;
  addedAt: number;
  openedAt: number | null;
  /** When the note last changed. Null until the room has said. */
  changedAt: number | null;
};

export type TeamSession = {
  id: string;
  device: string;
  createdAt: number;
  lastSeenAt: number;
  expiresAt: number;
  current: boolean;
};

export type AuditEntry = {
  id: number;
  at: number;
  actorId: string | null;
  actorName: string;
  /** Past-tense event name, for example "member.removed". */
  action: string;
  target: string | null;
  detail: Record<string, unknown>;
};

export type RoomPass = { pass: string; access: "view" | "edit"; expiresAt: number; guest: boolean };

export function teamPath(teamId: string, suffix = ""): string {
  return `${TEAM_API}/${encodeURIComponent(teamId)}${suffix}`;
}

/** Search reads a note again this long after its room was last opened. */
export const QUIET_MS = 10 * 60 * 1000;

/** For a server where TEAM_CREATE is "off". Teams that exist keep working. */
export const TEAMS_CLOSED = "New teams are switched off on this server.";

/** For a server where ROOM_CREATE is "team". Rooms that exist keep working. */
export const ROOMS_NEED_TEAM = "This server makes new rooms only inside a team.";

/** Else someone who may only edit could let the room expire, past the team's trash. */
export const TEAM_KEEPS_SETTINGS =
  "This room belongs to a team, so its password and expiry can't be changed here.";

/** An edit key made in the browser: 24 random bytes as base64url, like the servers make. */
export const NEW_EDIT_KEY = /^[A-Za-z0-9_-]{32}$/;
