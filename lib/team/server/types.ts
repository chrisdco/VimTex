import type { AuditEntry, LinkPolicy, TeamSettings } from "../contract.ts";
import type { TeamAction, TeamRole } from "../policy.ts";
import type { Stroke } from "../../sketch.ts";
import type { Route } from "./http.ts";

export type SqlValue = string | number | null | Uint8Array;
/** The little SQL the team needs; a Durable Object and node:sqlite both fit. */
export type Sql = {
  all<T = Record<string, SqlValue>>(query: string, ...params: SqlValue[]): T[];
  run(query: string, ...params: SqlValue[]): void;
  /** All or nothing. */
  transaction<T>(fn: () => T): T;
};

export type RoomResult = { ok: true } | { ok: false; status: number; error: string };

export type RoomVersion = {
  id: string;
  label: string;
  createdAt: number;
  kind: string | null;
  pinned: boolean;
  characters: number | null;
  by: string | null;
};
export type RoomAbout = {
  /** Last time the note changed or someone was in it; null when the room can't tell. */
  usedAt: number | null;
  /** Last time the note itself changed, as far as the room knows. */
  changedAt: number | null;
  /** The note and its versions. */
  bytes: number;
  /** When the server removes the room by itself if nobody opens it. */
  expiresAt: number | null;
  versions: RoomVersion[];
};
type Refused = Exclude<RoomResult, { ok: true }>;

/** What a team asks of rooms. Rooms trust these calls; only a team makes them. */
export type RoomGateway = {
  /** Hands the room to the team. `edit` proves the caller could edit it, `owner` that they made it. */
  attach(
    roomId: string,
    opts: { teamId: string; edit: string; owner?: string; linkPolicy: LinkPolicy },
  ): Promise<RoomResult>;
  setLinkPolicy(roomId: string, teamId: string, policy: LinkPolicy): Promise<RoomResult>;
  /** Makes a new room that belongs to the team from the start. */
  create(
    roomId: string,
    opts: { teamId: string; text: string; linkPolicy: LinkPolicy },
  ): Promise<RoomResult>;
  /** The note as it is now, with the drawings it shows. */
  readText(
    roomId: string,
    teamId: string,
  ): Promise<{ ok: true; text: string; sketches?: Record<string, Stroke[]> } | Refused>;
  /** Replaces the room's links; every old one stops working. */
  newLinks(
    roomId: string,
    teamId: string,
  ): Promise<{ ok: true; edit: string; view: string } | Refused>;
  /** Back to an ordinary link room, with new links. `edit` is the key it should get. */
  detach(
    roomId: string,
    teamId: string,
    edit?: string,
  ): Promise<{ ok: true; edit: string } | Refused>;
  /** Refuses passes issued to the member up to `at` (the team's clock), and closes their
   *  sockets. False means the room could not be told and must be asked again. */
  dropMember(roomId: string, teamId: string, memberId: string, at: number): Promise<boolean>;
  about(roomId: string, teamId: string): Promise<({ ok: true } & RoomAbout) | Refused>;
  /** For the trash: links and every pass issued up to `at` stop, everyone is disconnected, and
   *  the text is kept until `until` at least. False means ask again. */
  shut(roomId: string, teamId: string, at: number, until: number): Promise<boolean>;
  /** Out of the trash, with the links it had. */
  reopen(roomId: string, teamId: string, policy: LinkPolicy): Promise<RoomResult>;
  /** Removes the text and every version for good. True also when it was already gone. */
  erase(roomId: string, teamId: string): Promise<boolean>;
};

export type Actor = {
  id: string;
  name: string;
  role: TeamRole;
  /** Null when the request came with an API token instead of a browser session.
   *  The name then says so: "Ada (token: Backup)". */
  sessionId: string | null;
  /** An API token can do these things and no others, whatever its owner's role. */
  scopes?: ReadonlySet<TeamAction>;
};

export type TeamEvent = {
  action: string;
  target?: string | null;
  detail?: Record<string, unknown>;
};

/** How the team sends a message to an address someone typed in. */
export type Outbound = {
  /** Development only: also allow http and this machine. */
  local: boolean;
  /** Posts once, follows no redirect, and answers with the status. Throws if it can't. */
  post(url: string, headers: Record<string, string>, body: string): Promise<number>;
};

/** How the team reads pages elsewhere. Go through fetchJson, which checks the address first. */
export type Web = {
  /** "host" or "host:port" the person running this server vouches for, even inside a network. */
  trusted: string[];
  fetch(url: string, init: RequestInit): Promise<Response>;
};

export type TeamContext = {
  teamId: string;
  sql: Sql;
  /** Signs passes; shared with the rooms. */
  secret: string;
  rooms: RoomGateway;
  web: Web;
  now(): number;
  outbound: Outbound;
  /** Keeps work going after the response is sent. */
  later(work: Promise<unknown>): void;
  /** Runs the features' jobs no later than this time. */
  wakeAt(time: number): void;
  settings(): TeamSettings;
  /** What every feature adds to the team export. */
  exportData(): Record<string, unknown>;
  /** Removes this team's database. Nothing can be asked of the team afterwards. */
  destroy(): Promise<void>;
  /** Writes the audit log. Every change goes through here, once, after it worked. */
  record(actor: Pick<Actor, "id" | "name"> | null, event: TeamEvent): void;
};

export type TeamFeature = {
  name: string;
  /** Lists of SQL statements; each list runs once per team. */
  schema?: string[][];
  routes?: Route[];
  /** Recognises a request that has no browser session, such as an API token. */
  authenticate?(ctx: TeamContext, request: Request): Actor | null;
  /** Called after an event is in the log. Must not throw, and must be quick. */
  onEvent?(ctx: TeamContext, entry: AuditEntry): void;
  /** JSON files for the team export, by file name. Never put a secret or its hash in one. */
  exportData?(ctx: TeamContext): Record<string, unknown>;
  /** Background work. Returns when it next wants to run, or null. */
  job?(ctx: TeamContext): Promise<number | null>;
};

export type TeamRequest = {
  request: Request;
  /** The page this came from, already checked by the host. Null when a browser sent none. */
  origin: string | null;
  url: URL;
  params: string[];
  body: Record<string, unknown>;
  ctx: TeamContext;
};
