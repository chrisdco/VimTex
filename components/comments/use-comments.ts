"use client";

import { useSyncExternalStore } from "react";
import { useWorkspace } from "@/components/workspace/WorkspaceContext";
import { YJS_COMMENTS_KEY } from "@/lib/collab-contract";
import { newId } from "@/lib/comments/entries";
import { CommentStore, NO_COMMENTS } from "@/lib/comments/store";
import type { WorkspaceController } from "@/lib/workspace-controller";

/** A new random id per room, so it cannot connect a person across rooms. */
function whoAmI(roomId: string): string {
  const key = `vimtex:commentAs:${roomId}`;
  try {
    const known = localStorage.getItem(key);
    if (known) return known;
    const id = newId();
    localStorage.setItem(key, id);
    return id;
  } catch {
    // Private mode: own comments stay editable until the page closes.
    return newId();
  }
}

const stores = new WeakMap<WorkspaceController, CommentStore>();

function storeOf(workspace: WorkspaceController): CommentStore {
  let store = stores.get(workspace);
  if (!store) {
    store = new CommentStore({
      ytext: workspace.ytext,
      map: workspace.ydoc.getMap(YJS_COMMENTS_KEY),
      readOnly: workspace.readOnly,
      me: whoAmI(workspace.roomId),
    });
    stores.set(workspace, store);
  }
  return store;
}

const nothing = () => () => {};
const noComments = () => NO_COMMENTS;

/** The room's comments, one store shared by the panel, editor and preview. */
export function useComments() {
  const workspace = useWorkspace();
  const store = workspace && storeOf(workspace);
  const snapshot = useSyncExternalStore(
    store?.subscribe ?? nothing,
    store?.getSnapshot ?? noComments,
    noComments,
  );
  return { store, ...snapshot };
}
