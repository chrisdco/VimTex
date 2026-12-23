"use client";

import { useEffect, useState } from "react";
import { useWorkspace } from "@/components/workspace/WorkspaceContext";
import { teamFetch } from "@/lib/team/client";
import type { TeamInfo } from "@/lib/team/contract";
import { teamInAddress } from "@/lib/team/library-client";
import { can } from "@/lib/team/policy";
import { notify } from "@/lib/toasts";

/** Second button of "Save as template", in a team room, for people who may. */
export function SaveForTeam({ title, onDone }: { title: string; onDone: () => void }) {
  const workspace = useWorkspace();
  const [team, setTeam] = useState<TeamInfo | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const id = teamInAddress();
    if (id) teamFetch<TeamInfo>(id).then(setTeam, () => {});
  }, []);
  if (!team || !workspace || !can(team.me.role, "library.write", team.settings)) return null;

  const save = async () => {
    setBusy(true);
    try {
      await teamFetch(team.id, "/library/templates", {
        method: "POST",
        body: { title, content: workspace.getText() },
      });
      notify.success(`Saved for everyone in ${team.name}`);
      onDone();
    } catch (err) {
      notify.error(err instanceof Error ? err.message : "The template wasn't saved.");
      setBusy(false);
    }
  };
  return (
    <button
      type="button"
      disabled={!title || busy}
      onClick={() => void save()}
      className="vt-pill vt-pill--ghost vt-pill--label"
    >
      {busy ? "Saving…" : `Save for ${team.name}`}
    </button>
  );
}
