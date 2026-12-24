"use client";

import { useSyncExternalStore } from "react";
import { useWorkspace } from "@/components/workspace/WorkspaceContext";
import {
  EMPTY_SNAPSHOT,
  LiveSession,
  type LiveSnapshot,
} from "@/lib/live-session";
import type { WorkspaceController } from "@/lib/workspace-controller";

/** One session per room connection; it ends itself with the room's Y.Doc. */
const sessions = new WeakMap<WorkspaceController, LiveSession>();

function sessionFor(workspace: WorkspaceController): LiveSession {
  let session = sessions.get(workspace);
  if (!session) {
    session = new LiveSession({
      awareness: workspace.provider.awareness,
      ytext: workspace.ytext,
      isConnected: () => workspace.provider.wsconnected,
    });
    sessions.set(workspace, session);
  }
  return session;
}

const nothing = () => () => {};
const empty = () => EMPTY_SNAPSHOT;

/** Follow, present and point for the current room; null outside a live room. */
export function useLiveSession(): {
  session: LiveSession | null;
  live: LiveSnapshot;
  readOnly: boolean;
} {
  const workspace = useWorkspace();
  const session = workspace?.collaborationEnabled
    ? sessionFor(workspace)
    : null;
  const live = useSyncExternalStore(
    session?.subscribe ?? nothing,
    session?.getSnapshot ?? empty,
    empty,
  );
  return { session, live, readOnly: workspace?.readOnly ?? false };
}
