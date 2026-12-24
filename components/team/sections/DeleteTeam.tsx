"use client";

import "@/app/team/usage.css";
import { useCallback, useState } from "react";
import { teamFetch } from "@/lib/team/client";
import type { TeamDeletion } from "@/lib/team/data";
import { can } from "@/lib/team/policy";
import type { SectionProps } from "../sections";
import { Block, ErrorLine, Field, useLoad, when } from "../ui";
import { ExportTeam } from "./ExportTeam";

/** The last block of the team's settings. */
export function DeleteTeam({ team, reload }: SectionProps) {
  const load = useCallback(
    (signal: AbortSignal) => teamFetch<{ deletion: TeamDeletion | null }>(team.id, "/deletion", { signal }),
    [team],
  );
  const { data } = useLoad(load);
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (!can(team.me.role, "team.delete")) {
    return (
      <Block title="Delete this team">
        <p className="vt-team-note">Only an owner can delete the team.</p>
      </Block>
    );
  }
  const send = async (method: "POST" | "DELETE") => {
    setBusy(true);
    setError(null);
    try {
      await teamFetch(team.id, "/deletion", { method, ...(method === "POST" ? { body: { name } } : {}) });
      setOpen(false);
      setName("");
      reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : "That didn't work.");
    }
    setBusy(false);
  };

  if (data?.deletion) {
    return (
      <Block
        title="Delete this team"
        intro={`The team will be deleted on ${when(data.deletion.dueAt)}. Until then everything works, and any owner can undo it.`}
      >
        <button
          type="button"
          className="vt-team-btn vt-usage-gap"
          disabled={busy}
          onClick={() => void send("DELETE")}
        >
          Undo and keep the team
        </button>
        <ErrorLine>{error}</ErrorLine>
      </Block>
    );
  }
  return (
    <Block
      title="Delete this team"
      intro="Any owner can do this. The team stays for 7 more days, everyone in it sees that it is going, and any owner can undo it."
    >
      {open ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void send("POST");
          }}
        >
          <p className="vt-usage-gap">
            After 7 days this removes every room in the team with its text and versions, the trash, the library, all
            people and sign-ins, and the activity log. Files people have already downloaded stay with them. Backups made
            by whoever runs this server may hold a copy for longer.
          </p>
          <h3 className="vt-usage-gap">Keep a copy first</h3>
          <ExportTeam team={team} />
          <div className="vt-usage-form">
            <Field label={`Type the team's name, ${team.name}, to confirm`}>
              <input
                className="vt-team-input"
                value={name}
                autoComplete="off"
                onChange={(e) => setName(e.target.value)}
              />
            </Field>
            <div className="vt-team-actions">
              <button
                type="submit"
                className="vt-team-btn vt-team-btn--danger"
                disabled={busy || name.trim() !== team.name}
              >
                Delete in 7 days
              </button>
              <button type="button" className="vt-team-btn vt-team-btn--quiet" onClick={() => setOpen(false)}>
                Cancel
              </button>
            </div>
          </div>
          <ErrorLine>{error}</ErrorLine>
        </form>
      ) : (
        <button type="button" className="vt-team-btn vt-usage-gap" onClick={() => setOpen(true)}>
          Delete this team…
        </button>
      )}
    </Block>
  );
}
