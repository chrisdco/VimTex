"use client";

import "@/app/team/usage.css";
import { useCallback, useState } from "react";
import { teamFetch } from "@/lib/team/client";
import type { TeamInfo } from "@/lib/team/contract";
import type { TeamDeletion } from "@/lib/team/data";
import { can } from "@/lib/team/policy";
import { ErrorLine, useLoad, when } from "./ui";

/** Above every page while the team waits to be deleted, for everyone in it. */
export function DeletionNotice({ team, reload }: { team: TeamInfo; reload: () => void }) {
  // `team` is new after every reload, so asking or undoing shows here at once.
  const load = useCallback(
    (signal: AbortSignal) => teamFetch<{ deletion: TeamDeletion | null }>(team.id, "/deletion", { signal }),
    [team],
  );
  const { data } = useLoad(load);
  const [error, setError] = useState<string | null>(null);
  const deletion = data?.deletion;
  if (!deletion) return null;
  const undo = () =>
    teamFetch(team.id, "/deletion", { method: "DELETE" }).then(reload, (err: Error) => setError(err.message));
  return (
    <div className="vt-team-notice" role="status">
      <p>
        <strong>This team will be deleted on {when(deletion.dueAt)}.</strong> {deletion.byName} asked for it.
        {can(team.me.role, "team.delete") ? " Any owner can undo it." : " Only an owner can undo it."}
      </p>
      {can(team.me.role, "team.delete") ? (
        <button type="button" className="vt-team-btn" onClick={() => void undo()}>
          Keep this team
        </button>
      ) : null}
      <ErrorLine>{error}</ErrorLine>
    </div>
  );
}
