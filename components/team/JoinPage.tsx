"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { loadDisplayName, saveDisplayName } from "@/lib/collab";
import { rememberTeam, teamFetch } from "@/lib/team/client";
import type { TeamInfo } from "@/lib/team/contract";
import type { TeamRole } from "@/lib/team/policy";
import { aRole, day, ROLE_NOTES } from "@/lib/team/words";
import { useLinkSecret, type LinkSecret } from "./link-secret";
import { TeamFrame } from "./TeamApp";
import { ErrorLine, Field, useAction } from "./ui";

type Invite = { team: string; role: TeamRole; guestUntil: number | null };
type Found = { invite: Invite | null; problem: string; here: TeamInfo | null };

async function lookUp({ teamId, token }: LinkSecret): Promise<Found> {
  const [invite, here] = await Promise.allSettled([
    teamFetch<Invite>(teamId, "/join", { method: "POST", body: { token } }),
    teamFetch<TeamInfo>(teamId),
  ]);
  return {
    invite: invite.status === "fulfilled" ? invite.value : null,
    problem: invite.status === "rejected" ? (invite.reason as Error).message : "",
    here: here.status === "fulfilled" ? here.value : null,
  };
}

export function JoinPage() {
  const secret = useLinkSecret();
  const [found, setFound] = useState<{ of: LinkSecret; is: Found } | null>(null);
  useEffect(() => {
    if (!secret) return;
    let current = true;
    void lookUp(secret).then((is) => current && setFound({ of: secret, is }));
    return () => {
      current = false;
    };
  }, [secret]);

  return (
    <TeamFrame>
      <main className="vt-team-start">
        <Link href="/rooms" className="vt-brand vt-team-brand">
          VimTex
        </Link>
        {secret === null ? (
          <div>
            <h1>This invite link isn’t complete</h1>
            <p className="vt-team-note">
              Copy the whole link you were sent, including everything after the # sign, and open it
              again. If you reloaded this page, open the link again too.
            </p>
          </div>
        ) : !secret || found?.of !== secret ? (
          <p role="status">Reading the invite…</p>
        ) : (
          <Answer key={secret.token} secret={secret} {...found.is} />
        )}
      </main>
    </TeamFrame>
  );
}

function Answer({ secret, invite, problem, here }: { secret: LinkSecret } & Found) {
  if (here) {
    return (
      <div className="vt-team-stack">
        <h1>You’re already in {here.name}</h1>
        <p className="vt-team-note">
          You are signed in as {here.me.name}, {aRole(here.me.role)}. You don’t need this invite, and
          it has not been used.
        </p>
        <Link href={`/team/${here.id}/rooms`} className="vt-team-btn vt-team-btn--solid">
          Go to the team’s rooms
        </Link>
      </div>
    );
  }
  if (!invite) {
    return (
      <div>
        <h1>You can’t join with this link</h1>
        <p className="vt-team-note" role="alert">
          {problem}
        </p>
      </div>
    );
  }
  return <JoinForm secret={secret} invite={invite} />;
}

function JoinForm({ secret, invite }: { secret: LinkSecret; invite: Invite }) {
  const router = useRouter();
  const [name, setName] = useState(() => loadDisplayName() ?? "");
  const { busy, error, run } = useAction();
  const join = () =>
    run(async () => {
      await teamFetch(secret.teamId, "/join", { method: "POST", body: { token: secret.token, name } });
      if (!loadDisplayName()) saveDisplayName(name);
      rememberTeam({ id: secret.teamId, name: invite.team });
      router.push(`/team/${secret.teamId}/rooms`);
    });
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void join();
      }}
    >
      <div>
        <h1>Join {invite.team}</h1>
        <p className="vt-team-note">
          You were invited as {aRole(invite.role)}. {ROLE_NOTES[invite.role]}
          {invite.guestUntil ? ` Your access ends on ${day(invite.guestUntil)}.` : null}
        </p>
      </div>
      <Field label="Your name" hint="Teammates see this.">
        <input
          required
          autoFocus
          maxLength={60}
          autoComplete="name"
          className="vt-team-input"
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
      </Field>
      <ErrorLine>{error}</ErrorLine>
      <button type="submit" disabled={busy} className="vt-team-btn vt-team-btn--solid">
        {busy ? "Joining…" : "Join the team"}
      </button>
      <p className="vt-team-note">
        This browser stays signed in for 30 days. There is no password to remember.
      </p>
    </form>
  );
}
