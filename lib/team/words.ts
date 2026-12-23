/** The words every team page and the activity log use for roles, access and links. */
import type { LinkPolicy } from "./contract.ts";
import type { RoomAccess, TeamRole } from "./policy.ts";

export const ROLE_WORDS: Record<TeamRole, string> = {
  owner: "Owner",
  admin: "Admin",
  member: "Member",
  guest: "Guest",
};

export const ACCESS_WORDS: Record<RoomAccess, string> = {
  none: "No access",
  view: "Can view",
  edit: "Can edit",
};

export const LINK_WORDS: Record<LinkPolicy, string> = {
  off: "Links are off",
  view: "Links can view",
  edit: "Links can view or edit",
};

/** "an admin", "a guest". */
export function aRole(role: TeamRole): string {
  return `${/^[aeiou]/.test(role) ? "an" : "a"} ${role}`;
}

export function day(time: number): string {
  return new Date(time).toLocaleDateString(undefined, {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}
