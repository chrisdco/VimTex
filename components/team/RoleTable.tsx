"use client";

import type { TeamSettings } from "@/lib/team/contract";
import { can, canAssign, roomAccessFor, TEAM_ROLES, type TeamAction, type TeamRole } from "@/lib/team/policy";
import { ROLE_WORDS } from "@/lib/team/words";

/**
 * What each role can do, asked of the same function the server asks. A new
 * action does not compile until it has words here. Null: no row of its own.
 */
const ACTIONS: Record<TeamAction, string | null> = {
  "team.read": null,
  "room.list": null,
  "room.read": null,
  "library.read": "Use the library",
  "member.list": "See who is in the team",
  "room.add": "Add rooms",
  "invite.create": "Invite people",
  "library.write": "Change the library",
  "room.manage": "Manage every room",
  "invite.list": "See and cancel everyone’s invites",
  "member.manage": "Change roles and remove people",
  "audit.read": "Read the activity log",
  "usage.read": "See usage",
  "integration.manage": "Manage connections",
  "signin.manage": "Set how people sign in",
  "team.update": "Change team settings",
  "team.export": "Export the team’s data",
  "team.delete": "Delete the team",
};

function opens(role: TeamRole): string {
  if (roomAccessFor(role, "none", null) !== "none") return "Every room";
  if (roomAccessFor(role, "view", null) !== "none") return "Rooms open to the team";
  return "Rooms shared by name";
}

function gives(role: TeamRole): string {
  if (!can(role, "member.manage")) return "–";
  const roles = TEAM_ROLES.filter((r) => canAssign(role, r));
  return roles.length === TEAM_ROLES.length ? "Any" : roles.map((r) => ROLE_WORDS[r]).join(", ");
}

export function RoleTable({ settings }: { settings: TeamSettings }) {
  const answer = (role: TeamRole, action: TeamAction) =>
    can(role, action, settings) ? "Yes" : can(role, action) ? "Off in settings" : "–";
  const rows: [string, (role: TeamRole) => string][] = [
    ["Open rooms", opens],
    ["Give or change these roles", gives],
    ...(Object.entries(ACTIONS) as [TeamAction, string | null][])
      .filter((row): row is [TeamAction, string] => row[1] !== null)
      .map(([action, label]): [string, (role: TeamRole) => string] => [
        label,
        (role) => answer(role, action),
      ]),
  ];
  return (
    <div className="vt-team-scroll" role="region" aria-label="Roles table" tabIndex={0}>
      <table className="vt-team-table">
        <thead>
          <tr>
            <th scope="col">Can they…</th>
            {TEAM_ROLES.map((role) => (
              <th scope="col" key={role}>
                {ROLE_WORDS[role]}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map(([label, cell]) => (
            <tr key={label}>
              <th scope="row">{label}</th>
              {TEAM_ROLES.map((role) => {
                const text = cell(role);
                return (
                  <td key={role} data-no={text === "–" || undefined}>
                    {text === "–" ? <span aria-label="No">–</span> : text}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
