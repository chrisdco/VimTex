"use client";

import Link from "next/link";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { forgetTeam, rememberTeam, savedTeams, teamFetch, TeamRequestError, type SavedTeam } from "@/lib/team/client";
import type { TeamInfo } from "@/lib/team/contract";
import { can } from "@/lib/team/policy";
import { loadUiVariant, type UiVariant } from "@/lib/ui-variant";
import { useStudioColorTheme } from "@/lib/use-studio-color-theme";
import { DeletionNotice } from "./DeletionNotice";
import { SECTIONS } from "./sections";
import { SignIn } from "./SignIn";
import { TeamStart } from "./TeamStart";
import { ErrorLine } from "./ui";

/** The page around every team screen: theme, menu and who you are. */
export function TeamFrame({ children }: { children: ReactNode }) {
  const [variant, setVariant] = useState<UiVariant>("studio");
  const { theme, appearance } = useStudioColorTheme();
  useEffect(() => {
     
    setVariant(loadUiVariant());
  }, []);
  const studio = variant === "studio";
  return (
    <div
      className={studio ? "app-shell ui-studio vt-team" : "app-shell vt-team"}
      data-vt-theme={studio ? theme : undefined}
      data-vt-appearance={studio ? appearance : undefined}
    >
      {children}
    </div>
  );
}

export function TeamApp({ teamId, section }: { teamId: string | null; section: string | null }) {
  const [team, setTeam] = useState<TeamInfo | null>(null);
  const [teams, setTeams] = useState<SavedTeam[]>([]);
  const [problem, setProblem] = useState<{ status: number; text: string } | null>(null);

  const load = useCallback(() => {
    if (!teamId) return;
    teamFetch<TeamInfo>(teamId).then(
      (info) => {
        rememberTeam(info);
        setTeams(savedTeams());
        setTeam(info);
        setProblem(null);
      },
      (err: unknown) =>
        setProblem({
          status: err instanceof TeamRequestError ? err.status : 0,
          text: err instanceof Error ? err.message : "The team didn't load.",
        }),
    );
  }, [teamId]);
  useEffect(load, [load]);

  if (teamId && problem?.status === 401) {
    return (
      <TeamFrame>
        <main className="vt-team-start">
          <Link href="/rooms" className="vt-brand vt-team-brand">
            VimTex
          </Link>
          <SignIn teamId={teamId} onSignedIn={load} />
        </main>
      </TeamFrame>
    );
  }

  if (!teamId || problem?.status === 404) {
    return (
      <TeamFrame>
        <TeamStart
          missing={problem?.status === 404}
          onForget={(id) => forgetTeam(id)}
        />
      </TeamFrame>
    );
  }

  // For example a guest whose time is up. There is nothing to put in a menu.
  if (problem && !team) {
    return (
      <TeamFrame>
        <main className="vt-team-start">
          <Link href="/rooms" className="vt-brand vt-team-brand">
            VimTex
          </Link>
          <div className="vt-team-stack">
            <h1>{problem.status === 403 ? "You can’t open this team" : "The team didn’t load"}</h1>
            <p className="vt-team-note" role="alert">
              {problem.text}
            </p>
            <div className="vt-team-actions">
              <button type="button" className="vt-team-btn" onClick={load}>
                Try again
              </button>
              <Link href="/rooms" className="vt-team-btn vt-team-btn--quiet">
                Go to your own rooms
              </Link>
            </div>
          </div>
        </main>
      </TeamFrame>
    );
  }

  const shown = team ? SECTIONS.filter((s) => can(team.me.role, s.needs, team.settings)) : [];
  const current = shown.find((s) => s.id === section) ?? shown[0];
  return (
    <TeamFrame>
      <div className="vt-team-shell">
        <nav className="vt-team-nav" aria-label="Team">
          <Link href="/rooms" className="vt-brand vt-team-brand">
            VimTex
          </Link>
          <p className="vt-team-name">{team?.name ?? " "}</p>
          {(["work", "manage"] as const).map((group) => {
            const items = shown.filter((s) => s.group === group);
            return items.length > 0 ? (
              <ul key={group} aria-label={group === "manage" ? "Manage" : undefined}>
                {items.map((s) => (
                  <li key={s.id}>
                    <Link
                      href={`/team/${teamId}/${s.id}`}
                      aria-current={s.id === current?.id ? "page" : undefined}
                    >
                      {s.label}
                    </Link>
                  </li>
                ))}
              </ul>
            ) : null;
          })}
          {teams.length > 1 ? (
            <Link href="/team" className="vt-team-switch">
              Other teams
            </Link>
          ) : null}
          {team ? (
            <p className="vt-team-me">
              {team.me.name}
              <span>{team.me.role}</span>
            </p>
          ) : null}
        </nav>
        <main className="vt-team-main" key={current?.id}>
          <ErrorLine>{problem?.text}</ErrorLine>
          {team ? <DeletionNotice team={team} reload={load} /> : null}
          {team && current ? <current.View team={team} reload={load} /> : null}
        </main>
      </div>
    </TeamFrame>
  );
}
