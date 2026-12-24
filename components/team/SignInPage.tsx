"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { rememberTeam, teamFetch } from "@/lib/team/client";
import type { TeamInfo } from "@/lib/team/contract";
import { useLinkSecret, type LinkSecret } from "./link-secret";
import { TeamFrame } from "./TeamApp";
import { ErrorLine, useAction } from "./ui";

/** Uses a one-time sign-in link. It asks first: the link works once, and signs you in as someone. */
export function SignInPage() {
  const router = useRouter();
  const secret = useLinkSecret();
  const [here, setHere] = useState<{ of: LinkSecret; team: TeamInfo | null } | null>(null);
  const { busy, error, run } = useAction();
  useEffect(() => {
    if (!secret) return;
    let current = true;
    teamFetch<TeamInfo>(secret.teamId).then(
      (team) => current && setHere({ of: secret, team }),
      () => current && setHere({ of: secret, team: null }),
    );
    return () => {
      current = false;
    };
  }, [secret]);

  const signIn = ({ teamId, token }: LinkSecret) =>
    run(async () => {
      await teamFetch(teamId, "/sign-in", { method: "POST", body: { token } });
      // The team may still say no, for example to a guest whose time is up. Its page explains.
      await teamFetch<TeamInfo>(teamId).then(rememberTeam, () => {});
      router.push(`/team/${teamId}/rooms`);
    });

  const team = here?.team;
  return (
    <TeamFrame>
      <main className="vt-team-start">
        <Link href="/rooms" className="vt-brand vt-team-brand">
          VimTex
        </Link>
        {secret === null ? (
          <div>
            <h1>This sign-in link isn’t complete</h1>
            <p className="vt-team-note">
              Copy the whole link, including everything after the # sign, and open it again. If you
              reloaded this page, open the link again too.
            </p>
          </div>
        ) : !secret || here?.of !== secret ? (
          <p role="status">Reading the link…</p>
        ) : (
          <div className="vt-team-stack">
            <h1>{team ? `You’re already signed in to ${team.name}` : "Sign in on this browser"}</h1>
            <p className="vt-team-note">
              {team
                ? `You are ${team.me.name} here. The link has not been used. Using it replaces this sign-in with the person the link was made for.`
                : "This link works once. Use it only if you asked for it, or a teammate you know sent it to you."}
            </p>
            <ErrorLine>{error}</ErrorLine>
            <div className="vt-team-actions">
              {team ? (
                <Link href={`/team/${team.id}/rooms`} className="vt-team-btn vt-team-btn--solid">
                  Go to the team’s rooms
                </Link>
              ) : null}
              <button
                type="button"
                disabled={busy}
                className={team ? "vt-team-btn" : "vt-team-btn vt-team-btn--solid"}
                onClick={() => void signIn(secret)}
              >
                {busy ? "Signing in…" : team ? "Use the link anyway" : "Sign in"}
              </button>
            </div>
          </div>
        )}
      </main>
    </TeamFrame>
  );
}
