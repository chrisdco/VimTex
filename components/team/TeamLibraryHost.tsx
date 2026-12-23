"use client";

import { useEffect } from "react";
import { useWorkspace } from "@/components/workspace/WorkspaceContext";
import { readNoteMacros, setTeamMacros } from "@/lib/shared-macros";
import { teamFetch } from "@/lib/team/client";
import type { MacroLibrary } from "@/lib/team/library";
import { teamInAddress } from "@/lib/team/library-client";
import { onWriteTeamMacros } from "@/lib/team/note-macros";

const CHECK_MS = 60_000;

/**
 * Gives the open room its macros: the ones in the note, for everybody, and the
 * team's, for people signed in to it. Without a team it asks the server nothing.
 */
export function TeamLibraryHost({ roomId, note }: { roomId: string | null; note: string }) {
  const workspace = useWorkspace();

  useEffect(() => readNoteMacros(note), [note]);

  useEffect(() => {
    const teamId = teamInAddress();
    if (!teamId) return;
    let stopped = false;
    // A tab in the background asks nothing; it catches up when it is looked at.
    const check = () => {
      if (document.visibilityState !== "visible") return;
      teamFetch<MacroLibrary>(teamId, "/library/macros").then(
        ({ macros }) => !stopped && setTeamMacros(macros),
        // Signed out or offline: keep what the note already shows.
        () => {},
      );
    };
    check();
    const timer = window.setInterval(check, CHECK_MS);
    window.addEventListener("focus", check);
    document.addEventListener("visibilitychange", check);
    return () => {
      stopped = true;
      window.clearInterval(timer);
      window.removeEventListener("focus", check);
      document.removeEventListener("visibilitychange", check);
      setTeamMacros([]);
    };
  }, [roomId]);

  useEffect(() => (workspace ? onWriteTeamMacros(workspace) : undefined), [workspace]);

  return null;
}
