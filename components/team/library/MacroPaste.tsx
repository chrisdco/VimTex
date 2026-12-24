"use client";

import { useMemo, useState } from "react";
import { macroSet, macroSetProblem, readDefinitions, sameMacro, type MacroSet } from "@/lib/macros";
import type { LibraryMacro } from "@/lib/team/library";
import { ErrorLine, Field } from "../ui";
import type { MacroDraft } from "./MacroForm";
import { MacroChange, Maths, sampleOf } from "./Maths";

/** Adds many macros from a pasted preamble, after showing what was understood. */
export function MacroPaste({
  macros,
  library,
  busy,
  error,
  onSave,
  onCancel,
}: {
  macros: LibraryMacro[];
  library: MacroSet;
  busy: boolean;
  error: string | null;
  onSave: (drafts: MacroDraft[]) => void;
  onCancel: () => void;
}) {
  const [source, setSource] = useState("");
  const [replace, setReplace] = useState(false);
  const { fresh, different, same, skipped, next } = useMemo(() => {
    const read = readDefinitions(source);
    const known = new Map(macros.map((m) => [m.name, m]));
    return {
      fresh: read.macros.filter((m) => !known.has(m.name)),
      different: read.macros.filter((m) => known.has(m.name) && !sameMacro(m, known.get(m.name))),
      same: read.macros.filter((m) => sameMacro(m, known.get(m.name))).length,
      skipped: read.skipped,
      next: new Map([...library, ...macroSet(read.macros)]) as MacroSet,
    };
  }, [source, macros, library]);

  const saving = replace ? [...fresh, ...different] : fresh;
  const after = new Map([...library, ...macroSet(saving)]);
  const problem = saving
    .map((m) => ({ name: m.name, text: macroSetProblem(m.name, after) }))
    .find((p) => p.text);

  return (
    <form
      className="vt-lib-form vt-lib-form--paste"
      aria-label="Paste definitions"
      onSubmit={(event) => {
        event.preventDefault();
        if (saving.length === 0 || problem) return;
        const known = new Map(macros.map((m) => [m.name, m]));
        onSave(
          saving.map((m) => ({
            ...m,
            note: m.note || known.get(m.name)?.note || "",
            version: known.get(m.name)?.version,
          })),
        );
      }}
    >
      <Field
        label="Definitions from a .tex file"
        hint="\newcommand, \def and \DeclareMathOperator lines. A comment after a definition becomes its note."
      >
        <textarea
          className="vt-team-input vt-team-mono vt-lib-textarea"
          rows={8}
          autoFocus
          spellCheck={false}
          value={source}
          onChange={(e) => setSource(e.target.value)}
        />
      </Field>
      {fresh.length > 0 ? (
        <section aria-label="New macros">
          <h3>
            {fresh.length} new
          </h3>
          <ul className="vt-lib-found">
            {fresh.map((m) => (
              <li key={m.name}>
                <Maths tex={sampleOf(m)} macros={next} />
                <code>\{m.name}</code>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {different.length > 0 ? (
        <section aria-label="Already in the library">
          <h3>{different.length} already in the library, with another definition</h3>
          <ul className="vt-lib-found">
            {different.map((m) => (
              <li key={m.name}>
                <MacroChange before={library.get(m.name)!} after={m} was={library} is={next} />
                <code>\{m.name}</code>
              </li>
            ))}
          </ul>
          <label className="vt-lib-check">
            <input type="checkbox" checked={replace} onChange={(e) => setReplace(e.target.checked)} />
            Replace them. Notes in team rooms will show the new form.
          </label>
        </section>
      ) : null}
      {same > 0 ? (
        <p className="vt-lib-quiet">{same} {same === 1 ? "is" : "are"} already in the library as written.</p>
      ) : null}
      {skipped.length > 0 ? (
        <section aria-label="Left out">
          <h3>
            {skipped.length} {skipped.length === 1 ? "line" : "lines"} left out
          </h3>
          <ul className="vt-lib-skipped">
            {skipped.map((s) => (
              <li key={s.line + s.text}>
                <span>Line {s.line}</span>
                <code>{s.text}</code>
                <span>{s.why}</span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      <ErrorLine>{problem ? `\\${problem.name}: ${problem.text}` : error}</ErrorLine>
      <div className="vt-lib-buttons">
        <button
          type="submit"
          disabled={busy || saving.length === 0 || problem !== undefined}
          className="vt-team-btn vt-team-btn--solid"
        >
          {busy
            ? "Saving…"
            : saving.length === 0
              ? "Add macros"
              : `Add ${saving.length} ${saving.length === 1 ? "macro" : "macros"}`}
        </button>
        <button type="button" className="vt-team-btn vt-team-btn--quiet" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}
