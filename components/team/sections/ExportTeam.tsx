"use client";

import "@/app/team/usage.css";
import { useState } from "react";
import { dateStamp } from "@/lib/download-file";
import { teamFetch } from "@/lib/team/client";
import type { TeamInfo } from "@/lib/team/contract";
import type { NoteFormat } from "@/lib/team/export";
import { ErrorLine } from "../ui";

/** Makes the zip in this browser and saves it. */
export function ExportTeam({ team, onDone }: { team: TeamInfo; onDone?: () => void }) {
  const [format, setFormat] = useState<NoteFormat>("tex");
  const [status, setStatus] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const run = async () => {
    setBusy(true);
    setError(null);
    setStatus("Starting…");
    try {
      const { exportTeam, fileName } = await import("@/lib/team/export");
      const { file, rooms, missing } = await exportTeam(
        (path, method) => teamFetch(team.id, path, { method }),
        format,
        (done, total) => setStatus(`Read ${done} of ${total} rooms. Keep this page open.`),
      );
      const name = `${fileName(team.name)} ${dateStamp(Date.now())}.zip`;
      const url = URL.createObjectURL(file);
      const link = document.createElement("a");
      link.href = url;
      link.download = name;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
      setStatus(
        `Saved ${name} with ${rooms} ${rooms === 1 ? "room" : "rooms"}.${
          missing > 0 ? ` ${missing} could not be read; README.txt in the file names them.` : ""
        }`,
      );
      onDone?.();
    } catch (err) {
      setStatus("");
      setError(`The export stopped: ${err instanceof Error ? err.message : "something went wrong."} Nothing was saved.`);
    }
    setBusy(false);
  };

  return (
    <>
      <fieldset className="vt-usage-choices" disabled={busy}>
        <legend className="sr-only">Format of the notes</legend>
        {(
          [
            ["tex", "LaTeX files (.tex) that compile on their own"],
            ["md", "Markdown files (.md) with $ math"],
          ] as const
        ).map(([value, label]) => (
          <label key={value}>
            <input type="radio" name="format" checked={format === value} onChange={() => setFormat(value)} />
            {label}
          </label>
        ))}
      </fieldset>
      <button type="button" className="vt-team-btn vt-usage-gap" disabled={busy} onClick={() => void run()}>
        {busy ? "Exporting…" : "Export everything"}
      </button>
      <p role="status" className="vt-team-note">
        {status}
      </p>
      <ErrorLine>{error}</ErrorLine>
    </>
  );
}
