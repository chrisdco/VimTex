"use client";

import { useRef, useState } from "react";
import { dateStamp, downloadFile } from "@/lib/download-file";
import {
  applyPrefs,
  buildPrefsFile,
  MAX_PREFS_FILE_BYTES,
  parsePrefsFile,
  resetPrefs,
  type PrefValues,
} from "@/lib/prefs-backup";

/** Settings are read once in many places, so start the page again. */
function reload(): void {
  window.location.reload();
}

function saveFile(): void {
  const now = Date.now();
  downloadFile(
    `vimtex-settings-${dateStamp(now)}.json`,
    buildPrefsFile(localStorage, now),
    "application/json",
  );
}

type Pending = { kind: "reset" } | { kind: "load"; values: PrefValues };

export function PreferencesBackup() {
  const fileRef = useRef<HTMLInputElement>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const [error, setError] = useState<string | null>(null);

  const readFile = async (file: File | undefined) => {
    setPending(null);
    setError(null);
    if (!file) return;
    if (file.size > MAX_PREFS_FILE_BYTES) {
      setError("This file is too large. Nothing changed.");
      return;
    }
    try {
      const result = parsePrefsFile(await file.text());
      if (result.ok) setPending({ kind: "load", values: result.values });
      else setError(`${result.error} Nothing changed.`);
    } catch {
      setError("This file could not be read. Nothing changed.");
    }
  };

  const confirm = () => {
    if (pending?.kind === "load" && !applyPrefs(localStorage, pending.values)) {
      setPending(null);
      setError("This browser refused to store the settings. Nothing changed.");
      return;
    }
    if (pending?.kind === "reset") resetPrefs(localStorage);
    reload();
  };

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          className="vt-prefs-custom-slash-add"
          onClick={saveFile}
        >
          Save to a file
        </button>
        <button
          type="button"
          className="vt-prefs-custom-slash-add"
          onClick={() => fileRef.current?.click()}
        >
          Load a file…
        </button>
        <button
          type="button"
          className="vt-prefs-custom-slash-add"
          onClick={() => {
            setError(null);
            setPending({ kind: "reset" });
          }}
        >
          Reset all…
        </button>
        <input
          ref={fileRef}
          type="file"
          accept=".json,application/json"
          className="sr-only"
          tabIndex={-1}
          aria-label="Settings file"
          onChange={(e) => {
            void readFile(e.target.files?.[0]);
            e.target.value = "";
          }}
        />
      </div>
      {error ? (
        <p role="alert" className="text-xs text-[var(--error)]">
          {error}
        </p>
      ) : null}
      {pending ? (
        <div role="status" className="flex flex-col items-start gap-2">
          <p className="text-xs text-body">
            {pending.kind === "reset"
              ? "All settings go back to their defaults. Your custom slash commands and rooms stay. The page reloads."
              : "Your settings are replaced by the ones in this file. Custom slash commands are added to yours. The page reloads."}
          </p>
          <div className="flex gap-2">
            <button
              type="button"
              className="vt-prefs-custom-slash-add"
              onClick={confirm}
            >
              {pending.kind === "reset" ? "Reset settings" : "Use this file"}
            </button>
            <button
              type="button"
              className="vt-prefs-custom-slash-add"
              onClick={() => setPending(null)}
            >
              Cancel
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
