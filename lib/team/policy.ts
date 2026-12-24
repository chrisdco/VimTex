/**
 * Who may do what in a team. One pure module, used by the server to decide and
 * by the browser only to hide buttons that would be refused anyway.
 */

export const TEAM_ROLES = ["owner", "admin", "member", "guest"] as const;
export type TeamRole = (typeof TEAM_ROLES)[number];

export type TeamAction =
  | "team.read"
  | "team.update"
  | "team.delete"
  | "team.export"
  | "member.list"
  | "member.manage"
  | "invite.create"
  | "invite.list"
  | "room.list"
  | "room.read"
  | "room.add"
  | "room.manage"
  | "library.read"
  | "library.write"
  | "audit.read"
  | "integration.manage"
  | "signin.manage"
  | "usage.read";

const GUEST: TeamAction[] = ["team.read", "room.list", "room.read", "library.read"];
const MEMBER: TeamAction[] = [
  ...GUEST,
  "member.list",
  "invite.create",
  "room.add",
  "library.write",
];
const ADMIN: TeamAction[] = [
  ...MEMBER,
  "team.update",
  "team.export",
  "member.manage",
  "invite.list",
  "room.manage",
  "audit.read",
  "integration.manage",
  "signin.manage",
  "usage.read",
];
const ALLOWED: Record<TeamRole, ReadonlySet<TeamAction>> = {
  guest: new Set(GUEST),
  member: new Set(MEMBER),
  admin: new Set(ADMIN),
  owner: new Set([...ADMIN, "team.delete"]),
};

/** Settings an admin can change that narrow what members may do. */
export type PolicySettings = {
  membersCanInvite: boolean;
  membersCanAddRooms: boolean;
};

export function isTeamRole(value: unknown): value is TeamRole {
  return TEAM_ROLES.includes(value as TeamRole);
}

export function can(
  role: TeamRole,
  action: TeamAction,
  settings?: PolicySettings,
): boolean {
  if (role === "member" && settings) {
    if (action === "invite.create" && !settings.membersCanInvite) return false;
    if (action === "room.add" && !settings.membersCanAddRooms) return false;
  }
  return ALLOWED[role].has(action);
}

/** Lower number, more power. */
function rank(role: TeamRole): number {
  return TEAM_ROLES.indexOf(role);
}

/**
 * Whether someone may give a role, or change or remove a person who has it.
 * Nobody can hand out more than they hold, and only owners touch owners and admins.
 */
export function canAssign(actor: TeamRole, role: TeamRole): boolean {
  if (actor === "owner") return true;
  if (actor === "admin") return rank(role) > rank("admin");
  return actor === "member" && rank(role) >= rank("member");
}

export type RoomAccess = "none" | "view" | "edit";
const ACCESS: RoomAccess[] = ["none", "view", "edit"];

export function isRoomAccess(value: unknown): value is RoomAccess {
  return ACCESS.includes(value as RoomAccess);
}

/**
 * What a person can do in one team room: the larger of the room's default for
 * members and a grant made to them. Guests get grants only. Owners and admins
 * always get in, so no room can be locked away from the team.
 */
export function roomAccessFor(
  role: TeamRole,
  roomDefault: RoomAccess,
  grant: RoomAccess | null,
): RoomAccess {
  if (role === "owner" || role === "admin") return "edit";
  const base = role === "member" ? roomDefault : "none";
  return ACCESS[Math.max(ACCESS.indexOf(base), ACCESS.indexOf(grant ?? "none"))]!;
}
