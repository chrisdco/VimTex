"use client";

import { useState } from "react";
import { teamFetch } from "@/lib/team/client";
import type { TeamInfo, TeamMember } from "@/lib/team/contract";
import { canAssign, TEAM_ROLES, type TeamRole } from "@/lib/team/policy";
import { aRole, day, ROLE_NOTES, ROLE_WORDS } from "@/lib/team/words";
import { dateFrom, dateValue } from "./dates";
import { secretUrl } from "./link-secret";
import { Ask, ConfirmButton, CopyOnce, ErrorLine, Field, useAction } from "./ui";

/** Everything an admin can change about one person. */
export function MemberPanel({
  team,
  member,
  onChanged,
}: {
  team: TeamInfo;
  member: TeamMember;
  /** `what` is said on the page, because this panel may close. */
  onChanged: (what: string) => void;
}) {
  const self = member.id === team.me.id;
  const path = `/members/${member.id}`;
  const [role, setRole] = useState<TeamRole | null>(null);
  const [until, setUntil] = useState(() => (member.endsAt ? dateValue(member.endsAt) : ""));
  const [today] = useState(() => dateValue(Date.now()));
  const [link, setLink] = useState<string | null>(null);
  const { busy, error, run } = useAction();

  const changeRole = (to: TeamRole) =>
    run(async () => {
      await teamFetch(team.id, path, { method: "PATCH", body: { role: to } });
      setRole(null);
      onChanged(`${self ? "You are" : `${member.name} is`} now ${aRole(to)}.`);
    });
  const saveEnd = (endsAt: number | null) =>
    run(async () => {
      await teamFetch(team.id, `${path}/end`, { method: "PATCH", body: { endsAt } });
      setUntil(endsAt ? dateValue(endsAt) : "");
      onChanged(
        endsAt
          ? `${member.name}’s access ends after ${day(endsAt)}.`
          : `${member.name}’s access has no end date.`,
      );
    });

  return (
    <div className="vt-team-panel" role="group" aria-label={`Manage ${member.name}`}>
      <div className="vt-team-fields">
        <Field label="Role" hint={ROLE_NOTES[role ?? member.role]}>
          <select
            className="vt-team-input"
            disabled={busy}
            value={role ?? member.role}
            onChange={(e) => {
              const to = e.target.value as TeamRole;
              setRole(to === member.role ? null : to);
            }}
          >
            {TEAM_ROLES.filter((r) => canAssign(team.me.role, r)).map((r) => (
              <option key={r} value={r}>
                {ROLE_WORDS[r]}
              </option>
            ))}
          </select>
        </Field>
        {member.role === "guest" ? (
          <form
            className="vt-team-inline"
            onSubmit={(e) => {
              e.preventDefault();
              void saveEnd(dateFrom(until));
            }}
          >
            <Field label="Access ends" hint="They lose access at the end of this day. Leave it empty for no end.">
              <input
                type="date"
                min={today}
                className="vt-team-input"
                value={until}
                onChange={(e) => setUntil(e.target.value)}
              />
            </Field>
            <button type="submit" className="vt-team-btn" disabled={busy}>
              Save
            </button>
          </form>
        ) : null}
      </div>
      {role ? (
        <p>
          <Ask
            question={
              self
                ? `Make yourself ${aRole(role)}? You may not be able to change it back.`
                : `Make ${member.name} ${aRole(role)}? It takes effect now, also in rooms they have open.`
            }
            confirm="Change role"
            onConfirm={() => void changeRole(role)}
            onCancel={() => setRole(null)}
          />
        </p>
      ) : null}
      {link ? (
        <CopyOnce
          label={`Sign-in link for ${member.name}`}
          value={link}
          note={`Works once, for 15 minutes. Send it only to ${member.name}: whoever opens it is signed in as them.`}
        />
      ) : null}
      <ErrorLine>{error}</ErrorLine>
      {self ? null : (
        <div className="vt-team-actions">
          <button
            type="button"
            className="vt-team-btn"
            disabled={busy}
            onClick={() =>
              void run(async () => {
                const { token } = await teamFetch<{ token: string }>(team.id, "/sign-in-links", {
                  method: "POST",
                  body: { memberId: member.id },
                });
                setLink(secretUrl("sign-in", { teamId: team.id, token }));
              })
            }
          >
            Make a sign-in link
          </button>
          <ConfirmButton
            outlined
            question={`Remove ${member.name}? They are signed out and their open rooms close now. Their work stays.`}
            confirm="Remove"
            onConfirm={() =>
              void run(async () => {
                await teamFetch(team.id, path, { method: "DELETE" });
                onChanged(`${member.name} was removed.`);
              })
            }
          >
            Remove from team
          </ConfirmButton>
        </div>
      )}
    </div>
  );
}
