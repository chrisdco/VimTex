/** How other systems talk to a team: choices and JSON shapes, for server and browser. */
import type { AuditEntry } from "./contract.ts";
import type { TeamAction } from "./policy.ts";

/** What an API token can be allowed to do. Nothing outside this list, ever. */
export const TOKEN_SCOPES: { id: TeamAction; label: string; hint: string }[] = [
  { id: "room.list", label: "List rooms", hint: "Titles, dates and access settings" },
  { id: "room.read", label: "Read notes", hint: "The full text of any room you can open" },
  { id: "room.add", label: "Add rooms", hint: "Make a room with starting text. It can't change one later" },
  { id: "audit.read", label: "Read the activity log", hint: "Who did what, and when" },
  { id: "member.list", label: "List people", hint: "Names, roles and when they were last here" },
];

export type ApiToken = {
  id: string;
  name: string;
  scopes: TeamAction[];
  madeBy: string;
  createdAt: number;
  expiresAt: number;
  lastUsedAt: number | null;
};

type Detail = Record<string, unknown>;
type HookEvent = {
  label: string;
  /** The only parts of the log entry that leave the team. */
  fields: string[];
  say(who: string, d: Detail): string;
};

/** Log entries a webhook can be told about. To offer another, add it here. */
export const WEBHOOK_EVENTS: Record<string, HookEvent> = {
  "room.added": {
    label: "A room is added",
    fields: ["title"],
    say: (who, d) => `${who} added the room “${d.title}”.`,
  },
  "room.renamed": {
    label: "A room is renamed",
    fields: ["from", "to"],
    say: (who, d) => `${who} renamed the room “${d.from}” to “${d.to}”.`,
  },
  "room.removed": {
    label: "A room leaves the team",
    fields: ["title"],
    say: (who, d) => `${who} took the room “${d.title}” out of the team.`,
  },
  "member.joined": {
    label: "Someone joins",
    fields: ["name", "role"],
    say: (_who, d) => `${d.name} joined the team as ${d.role}.`,
  },
  "member.role_changed": {
    label: "Someone's role changes",
    fields: ["name", "from", "to"],
    say: (who, d) => `${who} changed ${d.name}'s role from ${d.from} to ${d.to}.`,
  },
  "member.left": {
    label: "Someone leaves",
    fields: ["name"],
    say: (_who, d) => `${d.name} left the team.`,
  },
  "member.removed": {
    label: "Someone is removed",
    fields: ["name"],
    say: (who, d) => `${who} removed ${d.name} from the team.`,
  },
};

export type WebhookFormat = "json" | "slack";

export type Webhook = {
  id: string;
  name: string;
  /** Only where it leads. The full address can be a secret of its own. */
  host: string;
  format: WebhookFormat;
  events: string[];
  createdAt: number;
  paused: "no" | "by you" | "failing";
  /** Since when nothing has got through, or null. */
  failingSince: number | null;
};

export type Delivery = {
  id: string;
  event: AuditEntry["action"];
  status: "waiting" | "sent" | "failed";
  tries: number;
  createdAt: number;
  triedAt: number | null;
  /** When it is sent again, if it is waiting. */
  nextAt: number | null;
  /** Why the last try failed. */
  problem: string | null;
};
