"use client";

import { useCallback, useState } from "react";
import { teamFetch } from "@/lib/team/client";
import type { TeamInvite, TeamMember } from "@/lib/team/contract";
import { can, canAssign } from "@/lib/team/policy";
import { day, ROLE_WORDS } from "@/lib/team/words";
import { InvitePeople } from "../InvitePeople";
import { LeaveTeam } from "../LeaveTeam";
import { MemberPanel } from "../MemberPanel";
import { RoleTable } from "../RoleTable";
import "@/app/team/people.css";
import type { SectionProps } from "../sections";
import { ago, Block, ConfirmButton, ErrorLine, SectionHead, StatusLine, useAction, useLoad } from "../ui";

const DAY = 24 * 60 * 60 * 1000;

export default function PeopleSection({ team, reload }: SectionProps) {
  const { me, settings } = team;
  const load = useCallback(
    async (signal: AbortSignal) => {
      const [people, open] = await Promise.all([
        teamFetch<{ members: TeamMember[] }>(team.id, "/members", { signal }),
        teamFetch<{ invites: TeamInvite[] }>(team.id, "/invites", { signal }),
      ]);
      return { members: people.members, invites: open.invites, now: Date.now() };
    },
    [team.id],
  );
  const { data, error, reload: again } = useLoad(load);
  const [inviting, setInviting] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const [said, setSaid] = useState("");
  const change = useAction();

  const members = data?.members ?? [];
  const now = data?.now ?? 0;
  const manages = can(me.role, "member.manage");
  const mayInvite = can(me.role, "invite.create", settings);
  const ending = manages ? members.filter((m) => m.endsAt !== null && m.endsAt < now + 7 * DAY) : [];
  const owners = members.filter((m) => m.role === "owner").length;
  const nameOf = (id: string) => members.find((m) => m.id === id)?.name ?? "someone who left";

  const changed = (what: string) => {
    setSaid(what);
    again();
    // Your own role decides what the menu shows.
    reload();
  };

  return (
    <>
      <SectionHead
        title="People"
        intro={
          mayInvite
            ? "People join with an invite link you send them. No email address is needed."
            : "Only owners and admins can invite people to this team."
        }
      >
        {mayInvite && !inviting ? (
          <button type="button" className="vt-team-btn vt-team-btn--solid" onClick={() => setInviting(true)}>
            Invite people
          </button>
        ) : null}
      </SectionHead>
      {inviting ? <InvitePeople team={team} onMade={again} onClose={() => setInviting(false)} /> : null}
      <ErrorLine>{error ?? change.error}</ErrorLine>
      {!data && !error ? <p role="status">Loading people…</p> : null}

      {ending.length > 0 ? (
        <Block title="Guest access ending">
          <ul className="vt-team-rows">
            {ending.map((m) => (
              <li key={m.id} className="vt-team-row">
                <p>
                  {m.name}
                  <small>
                    {m.endsAt! <= now ? `Ended on ${day(m.endsAt!)}` : `Ends after ${day(m.endsAt!)}`}
                  </small>
                </p>
                <button
                  type="button"
                  className="vt-team-btn"
                  disabled={change.busy}
                  onClick={() => {
                    const endsAt = Math.max(m.endsAt!, now) + 30 * DAY;
                    void change
                      .run(() =>
                        teamFetch(team.id, `/members/${m.id}/end`, { method: "PATCH", body: { endsAt } }),
                      )
                      .then((ok) => ok && changed(`${m.name}’s access now ends after ${day(endsAt)}.`));
                  }}
                >
                  Extend by 30 days<span className="sr-only"> for {m.name}</span>
                </button>
              </li>
            ))}
          </ul>
        </Block>
      ) : null}

      {data && data.invites.length > 0 ? (
        <Block title="Open invites">
          <ul className="vt-team-rows">
            {data.invites.map((invite) => {
              const title = invite.note || `Invite for ${invite.maxUses > 1 ? `${invite.role}s` : `one ${invite.role}`}`;
              return (
                <li key={invite.id} className="vt-team-row">
                  <p>
                    {title}
                    <small>
                      {[
                        ROLE_WORDS[invite.role],
                        `${invite.uses} of ${invite.maxUses} used`,
                        `works until ${day(invite.expiresAt)}`,
                        `made by ${nameOf(invite.createdBy)}`,
                        ...(invite.guestUntil ? [`their access ends after ${day(invite.guestUntil)}`] : []),
                      ].join(" · ")}
                    </small>
                  </p>
                  <ConfirmButton
                    question="Cancel this invite? The link stops working. People who joined stay."
                    confirm="Cancel invite"
                    onConfirm={() =>
                      void change
                        .run(() => teamFetch(team.id, `/invites/${invite.id}`, { method: "DELETE" }))
                        .then((ok) => ok && changed("The invite was cancelled."))
                    }
                  >
                    Cancel<span className="sr-only"> {title}</span>
                  </ConfirmButton>
                </li>
              );
            })}
          </ul>
        </Block>
      ) : null}

      {data ? (
        <Block title={members.length === 1 ? "1 person" : `${members.length} people`}>
          {me.role === "owner" && owners === 1 ? (
            <p className="vt-team-note">
              You are the only owner. Make a second person an owner, so the team still has one if you
              lose your sign-in.
            </p>
          ) : null}
          <StatusLine>{said}</StatusLine>
          <ul className="vt-team-rows" aria-label="People">
            {members.map((m) => {
              const mayManage = manages && canAssign(me.role, m.role);
              const ended = m.endsAt !== null && m.endsAt <= now;
              return (
                <li key={m.id}>
                  <div className="vt-team-row vt-people-row">
                    <p>
                      {m.name}
                      {m.id === me.id ? <span className="vt-team-mute"> (you)</span> : null}
                      <small>
                        Last seen {ago(m.lastSeenAt, now)}
                        {m.endsAt ? ` · access ${ended ? "ended" : "ends after"} ${day(m.endsAt)}` : ""}
                      </small>
                    </p>
                    <span className={m.role === "guest" ? "vt-team-guest" : undefined}>
                      {ROLE_WORDS[m.role]}
                    </span>
                    {mayManage ? (
                      <button
                        type="button"
                        className="vt-team-btn vt-team-btn--quiet"
                        aria-expanded={open === m.id}
                        onClick={() => setOpen(open === m.id ? null : m.id)}
                      >
                        {open === m.id ? "Close" : "Manage"}
                        <span className="sr-only"> {m.name}</span>
                      </button>
                    ) : (
                      <span />
                    )}
                  </div>
                  {open === m.id && mayManage ? (
                    <MemberPanel key={`${m.role}${m.endsAt}`} team={team} member={m} onChanged={changed} />
                  ) : null}
                </li>
              );
            })}
          </ul>
        </Block>
      ) : null}

      <Block title="What each role can do" intro="Whoever adds a room can also manage it, while they can edit it.">
        <RoleTable settings={settings} />
      </Block>
      <Block title="Leave" intro="Rooms you added stay in the team.">
        <LeaveTeam team={team} />
      </Block>
    </>
  );
}
