"use client";

import Link from "next/link";
import { useCallback, useState } from "react";
import { teamFetch } from "@/lib/team/client";
import type { TeamInfo } from "@/lib/team/contract";
import type { MySignIn } from "@/lib/team/signin";
import { canAssign, type TeamRole } from "@/lib/team/policy";
import { aRole, day, ROLE_NOTES, ROLE_WORDS } from "@/lib/team/words";
import { dateFrom, dateValue } from "./dates";
import { secretUrl } from "./link-secret";
import { CopyOnce, ErrorLine, Field, useAction, useLoad } from "./ui";

/** An owner nobody can let back in should hear it before others depend on the team. */
function SaveAWayIn({ team }: { team: TeamInfo }) {
  const load = useCallback(
    (signal: AbortSignal) => teamFetch<MySignIn>(team.id, "/sign-in/mine", { signal }),
    [team.id],
  );
  const { data } = useLoad(load);
  if (team.me.role !== "owner" || !data || data.passkeys.length > 0 || data.codesLeft > 0) return null;
  return (
    <p className="vt-team-invite-first">
      First, save a way back in for yourself. You are an owner, and if this browser forgets you, you
      can&apos;t get in again by yourself.{" "}
      <Link href={`/team/${team.id}/you`}>Add a passkey or recovery codes</Link>
    </p>
  );
}

/** Makes one invite link, and shows it once. */
export function InvitePeople({ team, onMade, onClose }: { team: TeamInfo; onMade: () => void; onClose: () => void }) {
  const roles = (["member", "guest", "admin"] as const).filter((r) => canAssign(team.me.role, r));
  const [role, setRole] = useState<TeamRole>("member");
  const [note, setNote] = useState("");
  const [uses, setUses] = useState("1");
  const [days, setDays] = useState("7");
  const [until, setUntil] = useState("");
  const [made, setMade] = useState<{ url: string; text: string } | null>(null);
  const [today] = useState(() => dateValue(Date.now()));
  const { busy, error, run } = useAction();

  const make = () =>
    run(async () => {
      const maxUses = role === "admin" ? 1 : Number(uses);
      const invite = await teamFetch<{ token: string; expiresAt: number }>(team.id, "/invites", {
        method: "POST",
        body: { role, note, maxUses, days: Number(days), guestUntil: role === "guest" ? dateFrom(until) : null },
      });
      setMade({
        url: secretUrl("join", { teamId: team.id, token: invite.token }),
        text: `${maxUses === 1 ? "One person" : `Up to ${maxUses} people`} can join as ${aRole(role)} until ${day(invite.expiresAt)}. This is the only time the link is shown.`,
      });
      onMade();
    });

  if (made) {
    return (
      <div className="vt-team-panel">
        <CopyOnce label="Invite link" value={made.url} note={made.text} />
        <div className="vt-team-actions">
          <button type="button" className="vt-team-btn" onClick={() => setMade(null)}>
            Make another
          </button>
          <button type="button" className="vt-team-btn vt-team-btn--quiet" onClick={onClose}>
            Done
          </button>
        </div>
      </div>
    );
  }
  return (
    <form
      className="vt-team-panel"
      aria-label="Invite people"
      onSubmit={(e) => {
        e.preventDefault();
        void make();
      }}
    >
      <SaveAWayIn team={team} />
      <div className="vt-team-fields">
        <Field label="They join as" hint={ROLE_NOTES[role]}>
          <select
            autoFocus
            className="vt-team-input"
            value={role}
            onChange={(e) => setRole(e.target.value as TeamRole)}
          >
            {roles.map((r) => (
              <option key={r} value={r}>
                {ROLE_WORDS[r]}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Name for this link (optional)" hint="Helps you find it later, for example “Tuesday class”.">
          <input className="vt-team-input" maxLength={80} value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>
        <Field
          label="How many people can use it"
          hint={role === "admin" ? "An invite for an admin works once." : "1 to 50."}
        >
          <input
            type="number"
            min={1}
            max={50}
            required
            className="vt-team-input"
            disabled={role === "admin"}
            value={role === "admin" ? "1" : uses}
            onChange={(e) => setUses(e.target.value)}
          />
        </Field>
        <Field label="The link works for" hint="People who joined stay when it ends.">
          <select className="vt-team-input" value={days} onChange={(e) => setDays(e.target.value)}>
            <option value="1">1 day</option>
            <option value="7">7 days</option>
            <option value="30">30 days</option>
            <option value="90">90 days</option>
          </select>
        </Field>
        {role === "guest" ? (
          <Field
            label="Their access ends (optional)"
            hint="At the end of this day they lose access by themselves. You can extend it."
          >
            <input
              type="date"
              min={today}
              className="vt-team-input"
              value={until}
              onChange={(e) => setUntil(e.target.value)}
            />
          </Field>
        ) : null}
      </div>
      <ErrorLine>{error}</ErrorLine>
      <div className="vt-team-actions">
        <button type="submit" disabled={busy} className="vt-team-btn vt-team-btn--solid">
          {busy ? "Making the link…" : "Make invite link"}
        </button>
        <button type="button" className="vt-team-btn vt-team-btn--quiet" onClick={onClose}>
          Close
        </button>
      </div>
    </form>
  );
}
