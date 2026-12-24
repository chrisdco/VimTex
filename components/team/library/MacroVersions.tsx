"use client";

import { useCallback, useMemo } from "react";
import { teamFetch } from "@/lib/team/client";
import { macroSet, sameMacro, type MacroSet } from "@/lib/macros";
import type { MacroVersion } from "@/lib/team/library";
import { ConfirmButton, ErrorLine, useLoad, when } from "../ui";
import { MacroChange } from "./Maths";

/** Earlier versions of the macro list, newest first, with what each one changed. */
export function MacroVersions({
  teamId,
  version,
  library,
  canWrite,
  busy,
  error,
  onRestore,
}: {
  teamId: string;
  version: number;
  library: MacroSet;
  canWrite: boolean;
  busy: boolean;
  error: string | null;
  onRestore: (version: number) => void;
}) {
  // `version` is a dependency so that the list follows every change.
  const load = useCallback(
    (signal: AbortSignal) =>
      teamFetch<{ versions: MacroVersion[] }>(teamId, `/library/versions?now=${version}`, { signal }),
    [teamId, version],
  );
  const { data, error: problem } = useLoad(load);
  if (problem) return <ErrorLine>{problem}</ErrorLine>;
  if (!data) return <p className="vt-lib-quiet">Loading…</p>;
  if (data.versions.length === 0) return <p className="vt-lib-quiet">Nothing has been changed yet.</p>;
  return (
    <>
      <ErrorLine>{error}</ErrorLine>
      <ol className="vt-lib-versions">
        {data.versions.map((v) => (
          <li key={v.version}>
            <div className="vt-lib-versions__head">
              <p>
                <strong>{v.by}</strong> {when(v.at)}
              </p>
              {v.version === version ? (
                <span className="vt-lib-quiet">This is the library now</span>
              ) : canWrite ? (
                <ConfirmButton
                  question="Put the whole list back as it was then?"
                  confirm={busy ? "Working…" : "Go back"}
                  onConfirm={() => onRestore(v.version)}
                >
                  Go back to this
                </ConfirmButton>
              ) : null}
            </div>
            <VersionChanges changes={v.changes} library={library} />
          </li>
        ))}
      </ol>
    </>
  );
}

function VersionChanges({ changes, library }: { changes: MacroVersion["changes"]; library: MacroSet }) {
  const { before, after } = useMemo(() => {
    const side = (key: "before" | "after") =>
      new Map([...library, ...macroSet(changes.flatMap((c) => c[key] ?? []))]) as MacroSet;
    return { before: side("before"), after: side("after") };
  }, [changes, library]);
  const row = (c: MacroVersion["changes"][number]) => (
    <li key={c.name}>
      <MacroChange before={c.before} after={c.after} was={before} is={after} />
      <span>
        <code>\{c.name}</code> {whatHappened(c)}
      </span>
    </li>
  );
  return (
    <>
      <ul className="vt-lib-found">{changes.slice(0, SHOWN).map(row)}</ul>
      {changes.length > SHOWN ? (
        <details className="vt-lib-more">
          <summary>{changes.length - SHOWN} more</summary>
          <ul className="vt-lib-found">{changes.slice(SHOWN).map(row)}</ul>
        </details>
      ) : null}
    </>
  );
}

const SHOWN = 6;

function whatHappened({ before, after }: MacroVersion["changes"][number]): string {
  if (!before) return "added";
  if (!after) return "deleted";
  return sameMacro(before, after) ? "got a new note" : "changed";
}
