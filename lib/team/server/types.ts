import type { LinkPolicy, TeamSettings } from "../contract.ts";
import type { TeamRole } from "../policy.ts";

export type SqlValue = string | number | null | Uint8Array;
/** The little SQL the team needs; a Durable Object and node:sqlite both fit. */
export type Sql = {
  all<T = Record<string, SqlValue>>(query: string, ...params: SqlValue[]): T[];
  run(query: string, ...params: SqlValue[]): void;
  /** All or nothing. */
  transaction<T>(fn: () => T): T;
};

export type RoomResult = { ok: true } | { ok: false; status: number; error: string };

/** What a team asks of rooms. Rooms trust these calls; only a team makes them. */
export type RoomGateway = {
  /** Hands the room to the team. `edit` proves the caller could edit it. */
  attach(
    roomId: string,
    opts: { teamId: string; edit: string; linkPolicy: LinkPolicy },
  ): Promise<RoomResult>;
  setLinkPolicy(roomId: string, teamId: string, policy: LinkPolicy): Promise<RoomResult>;
  /** Replaces the room's links; every old one stops working. */
  newLinks(
    roomId: string,
    teamId: string,
  ): Promise<{ ok: true; edit: string; view: string } | Exclude<RoomResult, { ok: true }>>;
  /** Back to an ordinary link room, with new links. */
  detach(
    roomId: string,
    teamId: string,
  ): Promise<{ ok: true; edit: string } | Exclude<RoomResult, { ok: true }>>;
  /** Refuses passes issued to the member until now, and closes their sockets. */
  dropMember(roomId: string, teamId: string, memberId: string): Promise<void>;
};

export type Actor = {
  id: string;
  name: string;
  role: TeamRole;
  /** Null when the request came with an API token instead of a browser session. */
  sessionId: string | null;
};

export type TeamEvent = {
  action: string;
  target?: string | null;
  detail?: Record<string, unknown>;
};

export type TeamContext = {
  teamId: string;
  sql: Sql;
  /** Signs passes; shared with the rooms. */
  secret: string;
  rooms: RoomGateway;
  now(): number;
  /** Keeps work going after the response is sent. */
  later(work: Promise<unknown>): void;
  /** Asks to be woken for jobs no later than this time. */
  wakeAt(time: number): void;
  settings(): TeamSettings;
  /** Writes the audit log. Every change goes through here, once, after it worked. */
  record(actor: Pick<Actor, "id" | "name"> | null, event: TeamEvent): void;
};

export type TeamRequest = {
  request: Request;
  url: URL;
  params: string[];
  body: Record<string, unknown>;
  ctx: TeamContext;
};
