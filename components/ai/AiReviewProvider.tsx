"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import toast from "react-hot-toast";
import { formatAiAcceptSnapshotLabel } from "@/lib/ai-accept-snapshot";
import {
  loadAiReviewPrefs,
  saveAiApplyMode,
  saveAiShowInPreview,
  saveAiSnapshotOnAccept,
  type AiApplyMode,
  type AiReviewPrefs,
} from "@/lib/ai-review-prefs";
import {
  AiReviewStore,
  type AiEditOutcome,
  type PendingAiEdit,
} from "@/lib/ai-review-store";
import type { LiveAiEdit } from "@/lib/ai-live-edit";
import { createRoomSnapshot } from "@/lib/room-snapshots";
import type { WorkspaceController } from "@/lib/workspace-controller";
import { useWorkspace } from "@/components/workspace/WorkspaceContext";

type AiReviewContextValue = {
  store: AiReviewStore;
  prefs: AiReviewPrefs;
  setApplyMode: (mode: AiApplyMode) => void;
  setShowInPreview: (enabled: boolean) => void;
  setSnapshotOnAccept: (enabled: boolean) => void;
  pending: PendingAiEdit | null;
  outcomes: Record<string, AiEditOutcome>;
  lastAuto: PendingAiEdit | null;
  /**
   * Propose an edit: confirm → pending; auto → apply + Undo toast.
   * `live` has followed `note` since the AI was asked.
   */
  proposeDocumentEdit: (
    note: WorkspaceController,
    edit: PendingAiEdit,
    live: LiveAiEdit,
  ) => void;
  acceptPending: () => void;
  rejectPending: () => void;
  undoLastAuto: () => void;
};

const AiReviewContext = createContext<AiReviewContextValue | null>(null);

export function AiReviewProvider({ children }: { children: ReactNode }) {
  const workspace = useWorkspace();
  const storeRef = useRef<AiReviewStore | null>(null);
  if (storeRef.current == null) storeRef.current = new AiReviewStore();
  const store = storeRef.current;

  const [prefs, setPrefs] = useState<AiReviewPrefs>(() => loadAiReviewPrefs());

  // An answer can arrive after the room, or the right to edit it, has changed.
  const workspaceRef = useRef(workspace);
  useEffect(() => {
    workspaceRef.current = workspace;
    store.reset();
  }, [workspace, store]);

  const snapshot = useSyncExternalStore(
    (onStoreChange) => store.subscribe(onStoreChange),
    () => store.getSnapshot(),
    () => store.getSnapshot(),
  );

  const setApplyMode = useCallback((mode: AiApplyMode) => {
    saveAiApplyMode(mode);
    setPrefs((prev) => ({ ...prev, applyMode: mode }));
  }, []);

  const setShowInPreview = useCallback((enabled: boolean) => {
    saveAiShowInPreview(enabled);
    setPrefs((prev) => ({ ...prev, showInPreview: enabled }));
  }, []);

  const setSnapshotOnAccept = useCallback((enabled: boolean) => {
    saveAiSnapshotOnAccept(enabled);
    setPrefs((prev) => ({ ...prev, snapshotOnAccept: enabled }));
  }, []);

  const undoLastAuto = useCallback(() => {
    if (!workspace || workspace.readOnly) return;
    const result = store.takeBack(workspace);
    if (result === "undone") {
      toast.success("AI edit undone");
    } else if (result) {
      toast(
        result === "partly"
          ? "AI edit undone, except where the text was changed since."
          : "Not undone: the text was changed since the AI edit.",
        { duration: 5_000 },
      );
    }
  }, [workspace, store]);

  const proposeDocumentEdit = useCallback(
    (note: WorkspaceController, edit: PendingAiEdit, live: LiveAiEdit) => {
      if (note !== workspaceRef.current || note.readOnly) {
        live.dispose();
        return;
      }

      if (prefs.applyMode === "auto") {
        // Auto-apply skips room snapshot (#89) — Undo toast is the recovery path.
        const result = store.applyNow(note, edit, live);
        if (result.status !== "applied") {
          toast("The text was changed while the AI answered, so nothing was applied.", {
            id: "ai-auto-apply",
            duration: 5_000,
          });
          return;
        }
        const total = result.applied + result.leftOut;
        toast(
          (t) => (
            <span className="flex items-center gap-2 text-sm">
              {result.leftOut > 0
                ? `Applied ${result.applied} of ${total} AI changes. The rest was edited meanwhile.`
                : "AI edit applied"}
              <button
                type="button"
                className="vt-btn vt-btn--ghost text-xs"
                onClick={() => {
                  toast.dismiss(t.id);
                  undoLastAuto();
                }}
              >
                Undo
              </button>
            </span>
          ),
          { duration: 12_000, id: "ai-auto-apply" },
        );
        return;
      }

      store.setPending(edit, live);
    },
    [prefs.applyMode, store, undoLastAuto],
  );

  const acceptPending = useCallback(() => {
    const pending = store.getPending();
    if (!workspace || !pending || workspace.readOnly) return;

    // Applied before anything is awaited: a slow checkpoint must not leave
    // time for the note to change again, or for a second click.
    const result = store.accept(workspace);
    if (!result) return;
    if (result.status === "look-again") {
      toast("The note changed just now. Look at the change again, then accept.", {
        id: "ai-look-again",
        duration: 4_000,
      });
      return;
    }
    if (result.status === "nothing-left") return;
    if (result.leftOut > 0) {
      const total = result.applied + result.leftOut;
      toast(`Applied ${result.applied} of ${total} changes. The rest of the note stays as it is.`, {
        duration: 5_000,
      });
    }

    if (prefs.snapshotOnAccept) {
      createRoomSnapshot(
        workspace.roomId,
        formatAiAcceptSnapshotLabel(pending.source, pending.createdAt),
        result.before,
      ).then(
        () =>
          toast.success("Checkpoint saved — restore via Version history", {
            duration: 3_500,
          }),
        (err: unknown) =>
          toast.error(
            `Edit applied, but the checkpoint was not saved${
              err instanceof Error && err.message ? `: ${err.message}` : "."
            }`,
            { duration: 5_000 },
          ),
      );
    }
  }, [workspace, store, prefs.snapshotOnAccept]);

  const rejectPending = useCallback(() => {
    const pending = store.getPending();
    if (!pending) return;
    store.commitRejected(pending.messageId);
  }, [store]);

  const value = useMemo<AiReviewContextValue>(
    () => ({
      store,
      prefs,
      setApplyMode,
      setShowInPreview,
      setSnapshotOnAccept,
      pending: snapshot.pending,
      outcomes: snapshot.outcomes,
      lastAuto: snapshot.lastAuto,
      proposeDocumentEdit,
      acceptPending,
      rejectPending,
      undoLastAuto,
    }),
    [
      store,
      prefs,
      setApplyMode,
      setShowInPreview,
      setSnapshotOnAccept,
      snapshot.pending,
      snapshot.outcomes,
      snapshot.lastAuto,
      proposeDocumentEdit,
      acceptPending,
      rejectPending,
      undoLastAuto,
    ],
  );

  return (
    <AiReviewContext.Provider value={value}>{children}</AiReviewContext.Provider>
  );
}

export function useAiReview(): AiReviewContextValue {
  const ctx = useContext(AiReviewContext);
  if (!ctx) {
    throw new Error("useAiReview must be used within AiReviewProvider");
  }
  return ctx;
}

/** Optional hook when provider may be absent (should not happen in shells). */
export function useAiReviewOptional(): AiReviewContextValue | null {
  return useContext(AiReviewContext);
}
