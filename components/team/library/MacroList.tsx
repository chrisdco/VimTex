"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { definitionOf, macroSet } from "@/lib/macros";
import { teamFetch } from "@/lib/team/client";
import type { LibraryMacro, MacroLibrary } from "@/lib/team/library";
import { ConfirmButton, ErrorLine, useLoad, when } from "../ui";
import { MacroForm, type MacroDraft } from "./MacroForm";
import { MacroPaste } from "./MacroPaste";
import { MacroVersions } from "./MacroVersions";
import { Maths, sampleOf } from "./Maths";

type Panel = "new" | "paste" | "versions" | null;

export function MacroList({ teamId, canWrite }: { teamId: string; canWrite: boolean }) {
  const load = useCallback(
    (signal: AbortSignal) => teamFetch<MacroLibrary>(teamId, "/library/macros", { signal }),
    [teamId],
  );
  const loaded = useLoad(load);
  const [saved, setSaved] = useState<MacroLibrary | null>(null);
  const [panel, setPanel] = useState<Panel>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  /** The row to return to once the form over it has closed. */
  const backTo = useRef<string | null>(null);
  useEffect(() => {
    if (open !== null || panel !== null || !backTo.current) return;
    listRef.current?.querySelector<HTMLElement>(`[data-macro="${backTo.current}"]`)?.focus();
    backTo.current = null;
  }, [open, panel, saved]);

  const data = saved ?? loaded.data;
  const library = useMemo(() => macroSet(data?.macros ?? []), [data]);
  const shown = useMemo(() => {
    const words = query.toLowerCase().replaceAll("\\", "").trim();
    return (data?.macros ?? []).filter((m) =>
      `${m.name} ${m.note} ${m.body}`.toLowerCase().replaceAll("\\", "").includes(words),
    );
  }, [data, query]);

  const show = (next: Panel, name: string | null = null) => {
    setPanel(next);
    setOpen(name);
    setError(null);
  };

  const save = async (path: string, method: "POST" | "DELETE", body?: object, focus?: string) => {
    setBusy(true);
    setError(null);
    try {
      setSaved(await teamFetch<MacroLibrary>(teamId, path, { method, body }));
      if (panel !== "versions") show(null);
      if (focus) backTo.current = focus;
    } catch (err) {
      setError(err instanceof Error ? err.message : "That wasn't saved.");
    } finally {
      setBusy(false);
    }
  };
  const saveMacros = (macros: MacroDraft[]) =>
    void save("/library/macros", "POST", { macros }, macros.length === 1 ? macros[0]!.name : undefined);

  // / goes to the search, as in Vim and on the rooms page.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement;
      if (event.key !== "/" || target.closest("input, textarea, select")) return;
      event.preventDefault();
      searchRef.current?.focus();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const moveInList = (event: React.KeyboardEvent) => {
    const step = { ArrowDown: 1, j: 1, ArrowUp: -1, k: -1 }[event.key];
    const target = event.target as HTMLElement;
    if (!step || event.metaKey || event.ctrlKey || !target.dataset.macro) return;
    event.preventDefault();
    const rows = [...(listRef.current?.querySelectorAll<HTMLElement>("[data-macro]") ?? [])];
    rows[rows.indexOf(target) + step]?.focus();
  };

  if (!data) {
    return loaded.error ? (
      <ErrorLine>{loaded.error}</ErrorLine>
    ) : (
      <p className="vt-lib-quiet">Loading…</p>
    );
  }
  const empty = data.macros.length === 0;
  const form = { library, busy, error, onCancel: () => {
    backTo.current = open;
    show(null);
  } };

  return (
    <>
      <div className="vt-lib-bar">
        {empty ? null : (
          <input
            ref={searchRef}
            type="search"
            className="vt-team-input"
            aria-label="Search macros"
            placeholder="Search macros"
            title="Press / to search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== "Enter" && e.key !== "ArrowDown") return;
              e.preventDefault();
              listRef.current?.querySelector<HTMLElement>("[data-macro]")?.focus();
            }}
          />
        )}
        {canWrite ? (
          <>
            <button
              type="button"
              className="vt-team-btn vt-team-btn--solid"
              aria-expanded={panel === "new"}
              onClick={() => show(panel === "new" ? null : "new")}
            >
              Add macro
            </button>
            <button
              type="button"
              className="vt-team-btn"
              aria-expanded={panel === "paste"}
              onClick={() => show(panel === "paste" ? null : "paste")}
            >
              Paste many
            </button>
          </>
        ) : null}
        {data.version > 0 ? (
          <button
            type="button"
            className="vt-team-btn vt-team-btn--quiet"
            aria-expanded={panel === "versions"}
            onClick={() => show(panel === "versions" ? null : "versions")}
          >
            Earlier versions
          </button>
        ) : null}
      </div>

      {panel === "new" ? (
        <MacroForm {...form} macro={null} onSave={(draft) => saveMacros([draft])} />
      ) : null}
      {panel === "paste" ? <MacroPaste {...form} macros={data.macros} onSave={saveMacros} /> : null}
      {panel === "versions" ? (
        <MacroVersions
          teamId={teamId}
          version={data.version}
          library={library}
          canWrite={canWrite}
          busy={busy}
          error={error}
          onRestore={(version) => void save(`/library/versions/${version}/restore`, "POST", {})}
        />
      ) : null}

      {panel === "versions" ? null : empty && panel === null ? (
        <p className="vt-lib-empty">
          {canWrite
            ? "No macros yet. Add one, or paste the definitions you keep at the top of your papers."
            : "No macros yet. Members of the team can add them."}
        </p>
      ) : shown.length === 0 && !empty ? (
        <p className="vt-lib-empty">No macro matches “{query}”.</p>
      ) : (
        <ul className="vt-lib-macros" ref={listRef} onKeyDown={moveInList} aria-label="Macros">
          {shown.map((macro) =>
            open === macro.name && canWrite ? (
              <li key={macro.name}>
                <MacroForm {...form} macro={macro} onSave={(draft) => saveMacros([draft])} />
                <div className="vt-lib-foot">
                  <span>
                    Last changed by {macro.changedBy}, {when(macro.changedAt)}
                  </span>
                  <ConfirmButton
                    question={`Delete \\${macro.name}? Notes that use it will show an error.`}
                    confirm="Delete"
                    onConfirm={() => void save(`/library/macros/${macro.name}`, "DELETE")}
                  >
                    Delete
                  </ConfirmButton>
                </div>
              </li>
            ) : (
              <MacroRow
                key={macro.name}
                macro={macro}
                library={library}
                onOpen={canWrite ? () => show(null, macro.name) : null}
              />
            ),
          )}
        </ul>
      )}
    </>
  );
}

function MacroRow({
  macro,
  library,
  onOpen,
}: {
  macro: LibraryMacro;
  library: ReturnType<typeof macroSet>;
  onOpen: (() => void) | null;
}) {
  const cells = (
    <>
      <span className="vt-lib-macro__maths">
        <Maths tex={sampleOf(macro)} macros={library} />
      </span>
      <code>{sampleOf(macro)}</code>
      <span className="vt-lib-macro__note">{macro.note}</span>
    </>
  );
  return (
    <li>
      {onOpen ? (
        <button
          type="button"
          className="vt-lib-macro"
          data-macro={macro.name}
          aria-label={`Change \\${macro.name}${macro.note ? `, ${macro.note}` : ""}`}
          title={definitionOf(macro)}
          onClick={onOpen}
        >
          {cells}
        </button>
      ) : (
        <div className="vt-lib-macro" title={definitionOf(macro)}>
          {cells}
        </div>
      )}
    </li>
  );
}
