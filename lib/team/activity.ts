/** Turns the activity log into words. Pure, so the page and the CSV say the same. */
import type { AuditEntry } from "./contract.ts";
import type { TeamRole } from "./policy.ts";
import { aRole, day } from "./words.ts";

type Detail = Record<string, unknown>;

const str = (value: unknown): string =>
  typeof value === "string" || typeof value === "number" ? String(value) : "";
const quote = (value: unknown): string => (str(value) ? `“${str(value)}”` : "a room");
const role = (value: unknown): string => aRole(str(value) as TeamRole);
const LINKS: Record<string, string> = { off: "off", view: "view only", edit: "view and edit" };
const links = (value: unknown): string => LINKS[str(value)] ?? str(value);
const ACCESS: Record<string, string> = { none: "no access", view: "view", edit: "edit" };
const access = (value: unknown): string => ACCESS[str(value)] ?? str(value);

const SETTINGS: Record<string, (to: unknown) => string> = {
  membersCanInvite: (to) => (to ? "let members invite people" : "stopped members from inviting people"),
  membersCanAddRooms: (to) => (to ? "let members add rooms" : "stopped members from adding rooms"),
  defaultLinkPolicy: (to) => `set links of newly added rooms to ${links(to)}`,
  maxLinkPolicy: (to) => `set the most any room link may allow to ${links(to)}`,
  defaultRoomAccess: (to) => `set what members can do in newly added rooms to ${access(to)}`,
};

/** What happened, after the person's name. */
const SENTENCES: Record<string, (d: Detail, entry: AuditEntry) => string> = {
  "team.created": (d) => `started the team ${quote(d.name)}`,
  "team.renamed": (d) => `renamed the team to ${quote(d.to)}`,
  "team.setting_changed": (d) =>
    SETTINGS[str(d.setting)]?.(d.to) ?? `changed the setting ${spaced(str(d.setting))}`,
  "member.joined": (d) => `joined as ${role(d.role)}`,
  "member.left": () => "left the team",
  "member.removed": (d) => `removed ${str(d.name)}, who was ${role(d.role)}`,
  "member.renamed": (d) => `changed their name from ${str(d.from)} to ${str(d.to)}`,
  "member.role_changed": (d, e) =>
    e.actorId === e.target
      ? `changed their own role from ${str(d.from)} to ${str(d.to)}`
      : `made ${str(d.name)} ${role(d.to)} (was ${role(d.from)})`,
  "member.signed_in": (d) => (d.with ? `signed in with a ${str(d.with)}` : "signed in"),
  "member.end_changed": (d) =>
    typeof d.endsAt === "number"
      ? `set ${str(d.name)}’s guest access to end on ${day(d.endsAt)}`
      : `removed the end date from ${str(d.name)}’s guest access`,
  "member.access_ended": (d) => `ended ${str(d.name)}’s guest access on its end date`,
  "session.ended": () => "signed out a browser",
  "sign_in_link.created": (d) => `made a one-time sign-in link for ${str(d.name)}`,
  "invite.created": (d) => {
    const uses = Number(d.maxUses);
    return `made an invite link for ${uses > 1 ? `up to ${uses} ${str(d.role)}s` : role(d.role)}${noted(d)}`;
  },
  "invite.cancelled": (d) => `cancelled an invite link for ${role(d.role)}${noted(d)}`,
  "room.added": (d) => `added the room ${quote(d.title)}`,
  "room.renamed": (d) => `renamed the room ${quote(d.from)} to ${quote(d.to)}`,
  "room.removed": (d) => `took the room ${quote(d.title)} out of the team`,
  "room.shared": (d) =>
    d.access === "none"
      ? `stopped sharing ${quote(d.title)} with ${str(d.name)}`
      : `gave ${str(d.name)} ${access(d.access)} access to ${quote(d.title)}`,
  "room.access_changed": (d) => `changed what members can do in ${quote(d.title)} to ${access(d.to)}`,
  "room.links_changed": (d) => `changed links to ${quote(d.title)} from ${links(d.from)} to ${links(d.to)}`,
  "room.links_replaced": (d) => `replaced the links to ${quote(d.title)}`,
  "room.opened_by_role": (d) =>
    `opened ${quote(d.title)} as ${role(d.role)}. It is not shared with them by name`,
};

function noted(d: Detail): string {
  return str(d.note) ? `, called ${quote(d.note)}` : "";
}

function spaced(name: string): string {
  return name.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/[_.]+/g, " ").toLowerCase();
}

/** An event nobody wrote a sentence for: "webhook.created" becomes "created webhook “CI”". */
function fallback(entry: AuditEntry): string {
  const words = spaced(entry.action).split(" ");
  const last = words.at(-1)!;
  const named = [entry.detail.name, entry.detail.title, entry.detail.label].map(str).find(Boolean);
  const what =
    words.length > 1 && /(ed|made|sent|set|run|left)$/.test(last)
      ? [last, ...words.slice(0, -1)].join(" ")
      : `did this: ${words.join(" ")}`;
  return named ? `${what} ${quote(named)}` : what;
}

/** One entry as a sentence: "Ana made Ben an admin (was a member)." */
export function describeEntry(entry: AuditEntry): string {
  const write = Object.hasOwn(SENTENCES, entry.action) ? SENTENCES[entry.action] : undefined;
  return `${entry.actorName} ${write ? write(entry.detail, entry) : fallback(entry)}.`;
}

/** Groups of events, by the first part of their name. */
const KINDS: Record<string, string> = {
  team: "Team and settings",
  member: "People",
  invite: "Invites",
  room: "Rooms",
  session: "Signing out",
  sign_in_link: "Sign-in links",
};

/** Filter choices: the known kinds, and any other kind seen in the log. */
export function activityKinds(entries: readonly AuditEntry[]): { id: string; label: string }[] {
  const ids = new Set([...Object.keys(KINDS), ...entries.map((e) => e.action.split(".")[0]!)]);
  return [...ids].map((id) => {
    const words = spaced(id);
    return { id, label: KINDS[id] ?? words.charAt(0).toUpperCase() + words.slice(1) };
  });
}

/** Quoted, and with a leading apostrophe if a spreadsheet would run it as a formula. */
function cell(value: string): string {
  const safe = /^\s*[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return `"${safe.replace(/"/g, '""')}"`;
}

export function entriesToCsv(entries: readonly AuditEntry[]): string {
  const rows = entries.map((e) =>
    [new Date(e.at).toISOString(), e.actorName, describeEntry(e), e.action, e.target ?? ""].map(cell).join(","),
  );
  // The mark at the start tells spreadsheets that the text is UTF-8.
  return `\ufeff${["Time (UTC),Person,What happened,Event,About", ...rows, ""].join("\r\n")}`;
}
