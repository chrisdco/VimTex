"use client";

import { useEffect, useId, useRef, useState } from "react";
import { dateStamp, downloadFile } from "@/lib/download-file";
import {
  buildMoveFile,
  MAX_MOVE_FILE_BYTES,
  mergeMoveFile,
  parseMoveFile,
  type MergeResult,
  type MoveFile,
  type RoomRow,
} from "@/lib/room-library";
import { applyMerge, loadRoomsState } from "@/lib/room-library-storage";
import { useDialogFocus } from "@/lib/use-dialog-focus";

type MoveRoomsDialogProps = {
  rows: RoomRow[];
  selectedIds: ReadonlySet<string>;
  onClose: () => void;
  onImported: (message: string) => void;
};

function rooms(n: number): string {
  return `${n} room${n === 1 ? "" : "s"}`;
}

/** Merge against storage as it is right now, not as the page last saw it. */
function mergeWithBrowser(file: MoveFile): MergeResult {
  const state = loadRoomsState();
  const known = new Set([
    ...Object.keys(state.library),
    ...Object.keys(state.keys),
    ...state.recent.map((r) => r.id),
  ]);
  const library = { ...state.library };
  for (const { id, at } of state.recent) {
    library[id] = {
      ...library[id],
      openedAt: Math.max(library[id]?.openedAt ?? 0, at),
    };
  }
  return mergeMoveFile({ library, keys: state.keys, known }, file);
}

function saveMoveFile(rows: RoomRow[]): void {
  const now = Date.now();
  const file = buildMoveFile({
    rows,
    keys: loadRoomsState().keys,
    origin: window.location.origin,
    now,
  });
  downloadFile(
    `vimtex-rooms-${dateStamp(now)}.json`,
    JSON.stringify(file, null, 2),
    "application/json",
  );
}

export function MoveRoomsDialog({
  rows,
  selectedIds,
  onClose,
  onImported,
}: MoveRoomsDialogProps) {
  const titleId = useId();
  const errorId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const [onlySelected, setOnlySelected] = useState(false);
  const [understood, setUnderstood] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<{
    file: MoveFile;
    preview: MergeResult;
  } | null>(null);
  useDialogFocus(true, dialogRef);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const chosen = onlySelected
    ? rows.filter((row) => selectedIds.has(row.id))
    : rows;
  const { keys } = loadRoomsState();
  const editKeys = chosen.filter((row) => keys[row.id]?.edit).length;

  const download = () => {
    saveMoveFile(chosen);
    setSaved(true);
  };

  const readFile = async (file: File | undefined) => {
    setPending(null);
    setError(null);
    if (!file) return;
    if (file.size > MAX_MOVE_FILE_BYTES) {
      setError("This file is too large. Nothing was added.");
      return;
    }
    try {
      const result = parseMoveFile(await file.text(), Date.now());
      if (!result.ok) {
        setError(`${result.error} Nothing was added.`);
        return;
      }
      setPending({ file: result.file, preview: mergeWithBrowser(result.file) });
    } catch {
      setError("This file could not be read. Nothing was added.");
    }
  };

  const add = () => {
    if (!pending) return;
    const merge = mergeWithBrowser(pending.file);
    if (!applyMerge(merge)) {
      setError(
        "This browser refused to store everything. Its storage may be full. Keep the file and try again.",
      );
      return;
    }
    onImported(
      `Added ${rooms(merge.added.length)}, updated ${merge.updated.length}.`,
    );
  };

  const otherSite =
    pending && pending.file.origin !== window.location.origin
      ? pending.file.origin
      : null;
  const nothingNew =
    pending != null &&
    pending.preview.added.length + pending.preview.updated.length === 0;

  return (
    <div
      ref={dialogRef}
      className="vt-overlay vt-rooms-overlay"
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="vt-dialog vt-elevated vt-rooms-dialog">
        <div className="vt-rooms-dialog__head">
          <h2 id={titleId}>Move to another browser</h2>
          <button type="button" className="vt-rooms-btn" onClick={onClose}>
            Close
          </button>
        </div>

        <section>
          <h3>Save a file from this browser</h3>
          {rows.length === 0 ? (
            <p>This browser has no rooms to save yet.</p>
          ) : (
            <>
              <p>
                It holds {rooms(chosen.length)}: titles, private names, pins and
                keys. The notes themselves are not in it.
              </p>
              <p className="vt-rooms-warning">
                <strong>Treat this file like a password.</strong>{" "}
                {editKeys > 0
                  ? `It holds the edit key for ${rooms(editKeys)}. Anyone who gets the file can open and change ${editKeys === 1 ? "that room" : "those rooms"}.`
                  : "Anyone who gets the file can open the rooms it has keys for."}{" "}
                It is not encrypted. Delete it once you have moved.
              </p>
              {selectedIds.size > 0 ? (
                <label className="vt-rooms-checkline">
                  <input
                    type="checkbox"
                    checked={onlySelected}
                    onChange={(e) => {
                      setOnlySelected(e.target.checked);
                      setSaved(false);
                    }}
                  />
                  Only the {rooms(selectedIds.size)} I selected
                </label>
              ) : null}
              <label className="vt-rooms-checkline">
                <input
                  type="checkbox"
                  checked={understood}
                  onChange={(e) => setUnderstood(e.target.checked)}
                />
                I understand that this file gives access to my rooms
              </label>
              <button
                type="button"
                className="vt-rooms-btn vt-rooms-btn--solid"
                disabled={!understood || chosen.length === 0}
                onClick={download}
              >
                Download file with keys
              </button>
              <p role="status" className="vt-rooms-status">
                {saved
                  ? "Your browser is saving the file. In the other browser, open Your rooms and add it there."
                  : ""}
              </p>
            </>
          )}
        </section>

        <section>
          <h3>Add a file from another browser</h3>
          <p>
            Only open a file you made yourself. It is read in this browser and
            is not uploaded. Keys and names already here are kept.
          </p>
          <input
            ref={fileRef}
            type="file"
            accept=".json,application/json"
            className="sr-only"
            tabIndex={-1}
            aria-label="Rooms file"
            onChange={(e) => {
              const file = e.target.files?.[0];
              void readFile(file);
              // Choosing the same file again must fire another change.
              e.target.value = "";
            }}
          />
          <button
            type="button"
            className="vt-rooms-btn"
            aria-describedby={error ? errorId : undefined}
            onClick={() => fileRef.current?.click()}
          >
            Choose file…
          </button>
          {error ? (
            <p id={errorId} role="alert" className="vt-rooms-error">
              {error}
            </p>
          ) : null}
          {pending ? (
            <div className="vt-rooms-preview" role="status">
              <p>
                Saved on {new Date(pending.file.exportedAt).toLocaleString()}.
              </p>
              <ul>
                <li>{rooms(pending.preview.added.length)} new here</li>
                <li>{rooms(pending.preview.updated.length)} updated</li>
                <li>{rooms(pending.preview.unchanged.length)} already the same</li>
                {pending.preview.conflicts.length > 0 ? (
                  <li>
                    {rooms(pending.preview.conflicts.length)} with a different
                    key here. The key in this browser stays.
                  </li>
                ) : null}
              </ul>
              {otherSite ? (
                <p className="vt-rooms-warning">
                  These rooms were saved on {otherSite}. They may not open on
                  this site.
                </p>
              ) : null}
              {nothingNew ? (
                <p>There is nothing to add.</p>
              ) : (
                <button
                  type="button"
                  className="vt-rooms-btn vt-rooms-btn--solid"
                  onClick={add}
                >
                  Add to this browser
                </button>
              )}
            </div>
          ) : null}
        </section>
      </div>
    </div>
  );
}
