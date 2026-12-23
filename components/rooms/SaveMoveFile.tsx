"use client";

import { useId, useState } from "react";
import { dateStamp, downloadFile } from "@/lib/download-file";
import {
  canEncrypt,
  encryptMoveFile,
  MIN_PASSPHRASE,
  suggestPassphrase,
} from "@/lib/move-file-crypto";
import { buildMoveFile, type RoomRow } from "@/lib/room-library";
import { loadRoomsState } from "@/lib/room-library-storage";

type SaveMoveFileProps = {
  rows: RoomRow[];
  selectedIds: ReadonlySet<string>;
};

export function countRooms(n: number): string {
  return `${n} room${n === 1 ? "" : "s"}`;
}

/** Without a passphrase the file is written as plain text. */
async function saveMoveFile(
  rows: RoomRow[],
  passphrase: string | null,
): Promise<void> {
  const now = Date.now();
  const text = JSON.stringify(
    buildMoveFile({
      rows,
      keys: loadRoomsState().keys,
      origin: window.location.origin,
      now,
    }),
    null,
    2,
  );
  downloadFile(
    `vimtex-rooms-${dateStamp(now)}${passphrase == null ? "" : "-encrypted"}.json`,
    passphrase == null ? text : await encryptMoveFile(text, passphrase),
    "application/json",
  );
}

export function SaveMoveFile({ rows, selectedIds }: SaveMoveFileProps) {
  const problemId = useId();
  const [encryptable] = useState(canEncrypt);
  const [encrypt, setEncrypt] = useState(encryptable);
  const [passphrase, setPassphrase] = useState("");
  const [again, setAgain] = useState("");
  const [visible, setVisible] = useState(false);
  const [onlySelected, setOnlySelected] = useState(false);
  const [understood, setUnderstood] = useState(false);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState<string | null>(null);

  if (rows.length === 0) return <p>This browser has no rooms to save yet.</p>;

  const chosen = onlySelected
    ? rows.filter((row) => selectedIds.has(row.id))
    : rows;
  const { keys } = loadRoomsState();
  const editKeys = chosen.filter((row) => keys[row.id]?.edit).length;
  const long = Array.from(passphrase).length >= MIN_PASSPHRASE;
  const same = passphrase === again;
  const problem =
    passphrase && !long
      ? `Use at least ${MIN_PASSPHRASE} characters. A few unrelated words work well.`
      : long && again && !same
        ? "The two passphrases are not the same."
        : "";
  const ready =
    chosen.length > 0 && !busy && (encrypt ? long && same : understood);

  const save = async () => {
    setBusy(true);
    setError(null);
    setStatus("");
    try {
      await saveMoveFile(chosen, encrypt ? passphrase : null);
      setStatus(
        "Your browser is saving the file. In the other browser, open Your rooms and add it there.",
      );
    } catch {
      setError("The file could not be made. Nothing was saved.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <form
      className="vt-rooms-form"
      onSubmit={(e) => {
        e.preventDefault();
        if (ready) void save();
      }}
    >
      <p>
        It holds {countRooms(chosen.length)}: titles, private names, pins and
        keys. The notes themselves are not in it.
      </p>
      {selectedIds.size > 0 ? (
        <label className="vt-rooms-checkline">
          <input
            type="checkbox"
            checked={onlySelected}
            onChange={(e) => setOnlySelected(e.target.checked)}
          />
          Only the {countRooms(selectedIds.size)} I selected
        </label>
      ) : null}
      {encryptable ? (
        <label className="vt-rooms-checkline">
          <input
            type="checkbox"
            checked={encrypt}
            onChange={(e) => {
              setEncrypt(e.target.checked);
              setUnderstood(false);
            }}
          />
          Protect the file with a passphrase
        </label>
      ) : (
        <p>
          This page is not on a secure (https) address, so this browser cannot
          encrypt the file here.
        </p>
      )}

      {encrypt ? (
        <>
          <input
            type={visible ? "text" : "password"}
            className="vt-rooms-input vt-rooms-wide"
            aria-label="Passphrase"
            placeholder="Passphrase"
            autoComplete="new-password"
            aria-describedby={problemId}
            value={passphrase}
            onChange={(e) => setPassphrase(e.target.value)}
          />
          <input
            type={visible ? "text" : "password"}
            className="vt-rooms-input vt-rooms-wide"
            aria-label="Passphrase again"
            placeholder="Passphrase again"
            autoComplete="new-password"
            aria-describedby={problemId}
            value={again}
            onChange={(e) => setAgain(e.target.value)}
          />
          <div className="vt-rooms-row">
            <button
              type="button"
              className="vt-rooms-btn"
              onClick={() => {
                const next = suggestPassphrase();
                setPassphrase(next);
                setAgain(next);
                setVisible(true);
              }}
            >
              Make one for me
            </button>
            <button
              type="button"
              className="vt-rooms-btn vt-rooms-btn--quiet"
              aria-pressed={visible}
              onClick={() => setVisible(!visible)}
            >
              Show passphrase
            </button>
          </div>
          <p id={problemId} role="status" className="vt-rooms-status">
            {problem}
          </p>
          <p>
            <strong>A lost passphrase cannot be recovered.</strong> Write it
            down, and do not keep it next to the file.
          </p>
        </>
      ) : (
        <>
          <p className="vt-rooms-warning">
            <strong>Treat this file like a password.</strong>{" "}
            {editKeys > 0
              ? `It holds the edit key for ${countRooms(editKeys)}. Anyone who gets the file can open and change ${editKeys === 1 ? "that room" : "those rooms"}.`
              : "Anyone who gets the file can open the rooms it has keys for."}{" "}
            It is not encrypted. Delete it once you have moved.
          </p>
          <label className="vt-rooms-checkline">
            <input
              type="checkbox"
              checked={understood}
              onChange={(e) => setUnderstood(e.target.checked)}
            />
            I understand that this file gives access to my rooms
          </label>
        </>
      )}

      <button
        type="submit"
        className="vt-rooms-btn vt-rooms-btn--solid"
        disabled={!ready}
      >
        {busy
          ? "Encrypting…"
          : encrypt
            ? "Download encrypted file"
            : "Download file with keys"}
      </button>
      {error ? (
        <p role="alert" className="vt-rooms-error">
          {error}
        </p>
      ) : null}
      <p role="status" className="vt-rooms-status">
        {status}
      </p>
    </form>
  );
}
