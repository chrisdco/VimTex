"use client";

import { useRef, useCallback, useEffect, useState } from "react";
import { useDialogFocus } from "@/lib/use-dialog-focus";
import { useWorkspace } from "@/components/workspace/WorkspaceContext";
import {
  createRoomSnapshot,
  deleteRoomSnapshot,
  listRoomSnapshots,
  restoreRoomSnapshot,
  type RoomSnapshotMeta,
} from "@/lib/room-snapshots";
import { notify } from "@/lib/toasts";

type RoomSnapshotsDialogProps = {
  open: boolean;
  roomId: string;
  onClose: () => void;
};

export function RoomSnapshotsDialog({
  open,
  roomId,
  onClose,
}: RoomSnapshotsDialogProps) {
  const workspace = useWorkspace();
  const [snapshots, setSnapshots] = useState<RoomSnapshotMeta[]>([]);
  const [label, setLabel] = useState("");
  const [busy, setBusy] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    setLoadError(null);
    try {
      setSnapshots(await listRoomSnapshots(roomId));
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : "Failed to load");
    }
  }, [roomId]);

  useEffect(() => {
    if (!open) return;
    setLabel("");
    void refresh();
  }, [open, refresh]);

  const dialogRef = useRef<HTMLDivElement>(null);
  useDialogFocus(open, dialogRef);

  if (!open) return null;

  const handleCreate = async () => {
    setBusy(true);
    try {
      // Prefer the connected client's buffer — same path as Pre-AI checkpoints.
      const text = workspace && !workspace.readOnly ? workspace.getText() : undefined;
      await createRoomSnapshot(roomId, label, text);
      setLabel("");
      notify.success("Checkpoint saved");
      await refresh();
    } catch (err) {
      notify.error(err instanceof Error ? err.message : "Save failed");
    } finally {
      setBusy(false);
    }
  };

  const handleRestore = async (snap: RoomSnapshotMeta) => {
    const ok = await notify.confirm({
      id: "vt-snapshots-restore",
      message: `Restore “${snap.label}” for the whole room? This replaces the shared note.`,
      confirmLabel: "Restore",
      cancelLabel: "Cancel",
    });
    if (!ok) return;
    if (!workspace || workspace.readOnly) {
      notify.error("Cannot restore in a read-only session.");
      return;
    }
    setBusy(true);
    try {
      const { text, applied } = await restoreRoomSnapshot(roomId, snap.id);
      if (!applied) {
        workspace.restoreSnapshotText(text);
      }
      notify.success("Checkpoint restored");
      onClose();
    } catch (err) {
      notify.error(err instanceof Error ? err.message : "Restore failed");
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async (snap: RoomSnapshotMeta) => {
    const ok = await notify.confirm({
      id: "vt-snapshots-delete",
      message: `Delete “${snap.label}”? This cannot be undone.`,
      confirmLabel: "Delete",
      cancelLabel: "Cancel",
      tone: "danger",
    });
    if (!ok) return;
    setBusy(true);
    try {
      await deleteRoomSnapshot(roomId, snap.id);
      notify.success("Checkpoint deleted");
      await refresh();
    } catch (err) {
      notify.error(err instanceof Error ? err.message : "Delete failed");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
      role="presentation"
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape") onClose();
      }}
    >
      <div
        className="flex max-h-[min(80vh,32rem)] w-full max-w-md flex-col rounded-lg border border-hairline bg-[color:var(--canvas)] p-4 shadow-xl"
        ref={dialogRef}
        role="dialog"
        aria-labelledby="room-snapshots-title"
        onPointerDown={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-2">
          <h2 id="room-snapshots-title" className="text-sm font-semibold text-ink">
            Version history
          </h2>
          <button
            type="button"
            className="vt-chat-icon-btn"
            aria-label="Close"
            onClick={onClose}
          >
            ×
          </button>
        </div>
        <p className="mt-1 text-xs text-mute">
          Manual checkpoints of the shared note. Restore replaces the live buffer.
        </p>

        <div className="mt-3 flex gap-2">
          <input
            type="text"
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            placeholder="Label (optional)"
            className="min-w-0 flex-1 rounded border border-hairline bg-transparent px-2 py-1.5 text-sm text-ink"
            disabled={busy}
          />
          <button
            type="button"
            className="vt-pill shrink-0"
            disabled={busy}
            onClick={() => void handleCreate()}
          >
            Save
          </button>
        </div>

        {loadError ? (
          <p className="mt-2 text-xs text-error">{loadError}</p>
        ) : null}

        <ul className="mt-3 min-h-0 flex-1 space-y-2 overflow-y-auto">
          {snapshots.length === 0 ? (
            <li className="text-xs text-mute">No checkpoints yet.</li>
          ) : (
            snapshots.map((snap) => (
              <li
                key={snap.id}
                className="rounded border border-hairline px-2 py-2 text-xs"
              >
                <p className="font-medium text-ink">{snap.label}</p>
                <p className="text-mute">
                  {new Date(snap.createdAt).toLocaleString()} · {snap.byteLength}{" "}
                  bytes
                </p>
                <div className="mt-2 flex gap-2">
                  <button
                    type="button"
                    className="vt-pill vt-pill--ghost"
                    disabled={busy || workspace?.readOnly}
                    onClick={() => void handleRestore(snap)}
                  >
                    Restore
                  </button>
                  <button
                    type="button"
                    className="vt-pill vt-pill--ghost"
                    disabled={busy}
                    onClick={() => void handleDelete(snap)}
                  >
                    Delete
                  </button>
                </div>
              </li>
            ))
          )}
        </ul>
      </div>
    </div>
  );
}
