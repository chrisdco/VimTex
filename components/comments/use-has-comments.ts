"use client";

import { useCallback, useSyncExternalStore } from "react";
import { YJS_COMMENTS_KEY } from "@/lib/collab-contract";
import type { WorkspaceController } from "@/lib/workspace-controller";

/** Until this is true, a room shows nothing about comments and loads nothing. */
export function useHasComments(workspace: WorkspaceController | null): boolean {
  const map = workspace?.ydoc.getMap(YJS_COMMENTS_KEY);
  return useSyncExternalStore(
    useCallback(
      (onChange) => {
        map?.observe(onChange);
        return () => map?.unobserve(onChange);
      },
      [map],
    ),
    () => (map?.size ?? 0) > 0,
    () => false,
  );
}
