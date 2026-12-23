"use client";

import { useEffect, useId, useRef, useState } from "react";
import {
  countRooms as rooms,
  SaveMoveFile,
} from "@/components/rooms/SaveMoveFile";
import {
  canEncrypt,
  decryptMoveFile,
  MAX_ENCRYPTED_FILE_BYTES,
  parseEncryptedMoveFile,
  type EncryptedMoveFile,
} from "@/lib/move-file-crypto";
import {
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
  const [locked, setLocked] = useState<EncryptedMoveFile | null>(null);
  const [passphrase, setPassphrase] = useState("");
  const [opening, setOpening] = useState(false);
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

  const showPreview = (text: string) => {
    const result = parseMoveFile(text, Date.now());
    if (result.ok) {
      setPending({ file: result.file, preview: mergeWithBrowser(result.file) });
    } else {
      setError(`${result.error} Nothing was added.`);
    }
  };

  const readFile = async (file: File | undefined) => {
    if (!file) return;
    setPending(null);
    setLocked(null);
    setPassphrase("");
    setError(null);
    if (file.size > MAX_ENCRYPTED_FILE_BYTES) {
      setError("This file is too large. Nothing was added.");
      return;
    }
    try {
      const text = await file.text();
      const sealed = parseEncryptedMoveFile(text);
      if (sealed.kind === "other") showPreview(text);
      else if (sealed.kind === "error") {
        setError(`${sealed.error} Nothing was added.`);
      } else if (!canEncrypt()) {
        setError(
          "This file is encrypted. This page is not on a secure (https) address, so this browser cannot open it here. Nothing was added.",
        );
      } else setLocked(sealed.file);
    } catch {
      setError("This file could not be read. Nothing was added.");
    }
  };

  const unlock = async () => {
    if (!locked) return;
    setOpening(true);
    setError(null);
    try {
      const text = await decryptMoveFile(locked, passphrase);
      if (text == null) {
        setError(
          "The file did not open. The passphrase is wrong, or the file is damaged or was changed. Nothing was added.",
        );
        return;
      }
      setLocked(null);
      setPassphrase("");
      showPreview(text);
    } catch {
      setError("This browser could not open the file. Nothing was added.");
    } finally {
      setOpening(false);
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
          <SaveMoveFile rows={rows} selectedIds={selectedIds} />
        </section>

        <section>
          <h3>Add a file from another browser</h3>
          <p>
            Only open a file you made yourself. It is read in this browser and
            is not uploaded. It adds what is missing here and changes nothing you
            already have.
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
            disabled={opening}
            aria-describedby={error ? errorId : undefined}
            onClick={() => fileRef.current?.click()}
          >
            Choose file…
          </button>
          {locked ? (
            <form
              className="vt-rooms-form"
              onSubmit={(e) => {
                e.preventDefault();
                if (passphrase && !opening) void unlock();
              }}
            >
              <p>This file is encrypted. Type the passphrase it was saved with.</p>
              <input
                autoFocus
                type="password"
                className="vt-rooms-input vt-rooms-wide"
                aria-label="Passphrase for this file"
                autoComplete="off"
                value={passphrase}
                onChange={(e) => setPassphrase(e.target.value)}
              />
              <button
                type="submit"
                className="vt-rooms-btn vt-rooms-btn--solid"
                disabled={!passphrase || opening}
              >
                {opening ? "Opening…" : "Open file"}
              </button>
            </form>
          ) : null}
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
                {pending.preview.keptViewOnly.length > 0 ? (
                  <li>
                    {rooms(pending.preview.keptViewOnly.length)} you can only
                    view here. The file has an edit key, which is not added
                    because a wrong one would stop the room from opening. If
                    you trust the file, forget the room here and add the file
                    again.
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
