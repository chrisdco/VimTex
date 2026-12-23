"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { loadDisplayName, saveDisplayName } from "@/lib/collab";
import { rememberTeam, savedTeams, teamFetch, type SavedTeam } from "@/lib/team/client";
import { ErrorLine, Field } from "./ui";

/** Shown when no team is open: your teams, and making a new one. */
export function TeamStart({
  missing,
  onForget,
}: {
  missing: boolean;
  onForget: (id: string) => void;
}) {
  const router = useRouter();
  const [teams, setTeams] = useState<SavedTeam[]>([]);
  const [name, setName] = useState("");
  const [myName, setMyName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
     
    setTeams(savedTeams());
    setMyName(loadDisplayName() ?? "");
  }, []);

  const create = async () => {
    setBusy(true);
    setError(null);
    try {
      const team = await teamFetch<SavedTeam>(null, "", { method: "POST", body: { name, myName } });
      if (!loadDisplayName()) saveDisplayName(myName);
      rememberTeam(team);
      router.push(`/team/${team.id}/rooms`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "The team wasn't made.");
      setBusy(false);
    }
  };

  return (
    <main className="vt-team-start">
      <Link href="/rooms" className="vt-brand vt-team-brand">
        VimTex
      </Link>
      <ErrorLine>{missing ? "There is no team at this address." : null}</ErrorLine>
      {teams.length > 0 ? (
        <section>
          <h1>Your teams</h1>
          <ul className="vt-team-list">
            {teams.map((t) => (
              <li key={t.id}>
                <Link href={`/team/${t.id}/rooms`}>{t.name}</Link>
                <button
                  type="button"
                  className="vt-team-btn vt-team-btn--quiet"
                  onClick={() => {
                    onForget(t.id);
                    setTeams(savedTeams());
                  }}
                >
                  Take off this list
                </button>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void create();
        }}
      >
        <h1>{teams.length > 0 ? "New team" : "Start a team"}</h1>
        <p className="vt-team-note">
          Keep rooms together, choose who gets in, and take access back when someone leaves.
        </p>
        <Field label="Team name">
          <input
            required
            maxLength={60}
            className="vt-team-input"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </Field>
        <Field label="Your name" hint="Teammates see this.">
          <input
            required
            maxLength={60}
            className="vt-team-input"
            value={myName}
            onChange={(e) => setMyName(e.target.value)}
          />
        </Field>
        <ErrorLine>{error}</ErrorLine>
        <button type="submit" disabled={busy} className="vt-team-btn vt-team-btn--solid">
          {busy ? "Making the team…" : "Make the team"}
        </button>
      </form>
    </main>
  );
}
