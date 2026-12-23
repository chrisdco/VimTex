"use client";

import { useId, useMemo, useState } from "react";
import {
  MACRO_LIMITS,
  macroProblem,
  macroSetProblem,
  readDefinitions,
  type MacroSet,
} from "@/lib/macros";
import { LIBRARY_LIMITS, type LibraryMacro } from "@/lib/team/library";
import { ErrorLine, Field } from "../ui";
import { macroWarnings, Maths, sampleOf } from "./Maths";

export type MacroDraft = { name: string; args: number; body: string; note: string; version?: number };

/** Adds a macro, or changes one. The name stays, because notes already use it. */
export function MacroForm({
  macro,
  library,
  busy,
  error,
  onSave,
  onCancel,
}: {
  macro: LibraryMacro | null;
  library: MacroSet;
  busy: boolean;
  error: string | null;
  onSave: (draft: MacroDraft) => void;
  onCancel: () => void;
}) {
  const nameId = useId();
  const [draft, setDraft] = useState<MacroDraft>(() => ({
    name: macro?.name ?? "",
    args: macro?.args ?? 0,
    body: macro?.body ?? "",
    note: macro?.note ?? "",
    version: macro?.version,
  }));
  const { name, args, body } = draft;
  const next = useMemo(() => new Map(library).set(name, { name, args, body }), [library, name, args, body]);
  const problem =
    (!macro && library.has(name) ? `\\${name} is already in the library. Change it there.` : null) ??
    macroProblem({ name, args, body }) ??
    macroSetProblem(name, next);
  const warnings = useMemo(
    () => (problem ? [] : macroWarnings({ name, args, body }, macro, library)),
    [problem, name, args, body, macro, library],
  );
  const started = name !== "" && body !== "";

  /** A whole \newcommand line, pasted into either field, fills the form. */
  const pasted = (event: React.ClipboardEvent) => {
    const found = readDefinitions(event.clipboardData.getData("text")).macros;
    const only = found[0];
    if (found.length !== 1 || !only || (macro && only.name !== macro.name)) return;
    event.preventDefault();
    setDraft({ ...draft, ...only, note: only.note || draft.note });
  };

  return (
    <form
      className="vt-lib-form"
      aria-label={macro ? `Change \\${macro.name}` : "New macro"}
      onSubmit={(event) => {
        event.preventDefault();
        if (!problem) onSave({ ...draft, body: body.trim() });
      }}
      onKeyDown={(event) => {
        if (event.key !== "Escape") return;
        event.stopPropagation();
        onCancel();
      }}
    >
      <div className="vt-lib-form__preview" aria-live="polite">
        {started && !problem ? (
          <Maths tex={sampleOf(draft)} macros={next} display />
        ) : (
          <span className="vt-lib-quiet">The macro shows here as you type.</span>
        )}
      </div>
      <div className="vt-lib-form__fields">
        <Field label="Name" controlId={nameId}>
          <span className="vt-lib-name">
            <span aria-hidden>\</span>
            <input
              id={nameId}
              className="vt-team-input vt-team-mono"
              value={name}
              readOnly={macro !== null}
              autoFocus={macro === null}
              maxLength={MACRO_LIMITS.name + 1}
              spellCheck={false}
              autoCapitalize="off"
              autoComplete="off"
              placeholder="norm"
              onPaste={pasted}
              onChange={(e) => setDraft({ ...draft, name: e.target.value.replace(/^\\/, "").trim() })}
            />
          </span>
        </Field>
        <Field label="Arguments">
          <select
            className="vt-team-input"
            value={args}
            onChange={(e) => setDraft({ ...draft, args: Number(e.target.value) })}
          >
            {Array.from({ length: 10 }, (_, n) => (
              <option key={n} value={n}>
                {n === 0 ? "None" : n}
              </option>
            ))}
          </select>
        </Field>
        <div className="vt-lib-form__wide">
          <Field label="Definition" hint="Write #1, #2 where the arguments go.">
            <input
              className="vt-team-input vt-team-mono"
              value={body}
              autoFocus={macro !== null}
              maxLength={MACRO_LIMITS.body}
              spellCheck={false}
              autoCapitalize="off"
              autoComplete="off"
              placeholder="\left\lVert #1 \right\rVert"
              onPaste={pasted}
              onChange={(e) => {
                const value = e.target.value;
                // Writing #2 means there are two arguments.
                const highest = Math.max(0, ...[...value.matchAll(/#([1-9])/g)].map((m) => Number(m[1])));
                setDraft({ ...draft, body: value, args: Math.max(args, highest) });
              }}
            />
          </Field>
        </div>
        <div className="vt-lib-form__wide">
          <Field label="Note (optional)">
            <input
              className="vt-team-input"
              value={draft.note}
              maxLength={LIBRARY_LIMITS.note}
              placeholder="When to use it"
              onChange={(e) => setDraft({ ...draft, note: e.target.value })}
            />
          </Field>
        </div>
      </div>
      {started && problem ? <ErrorLine>{problem}</ErrorLine> : null}
      {warnings.length > 0 ? (
        <ul className="vt-lib-warnings" aria-label="Before you save" role="status">
          {warnings.map((w) => (
            <li key={w.text}>
              {w.text}
              {w.builtIn ? (
                <>
                  {" "}
                  LaTeX shows <Maths tex={w.builtIn} macros={new Map()} />
                </>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
      <ErrorLine>{error}</ErrorLine>
      <div className="vt-lib-buttons">
        <button type="submit" disabled={busy || problem !== null} className="vt-team-btn vt-team-btn--solid">
          {busy ? "Saving…" : warnings.length > 0 ? "Save anyway" : macro ? "Save" : "Add macro"}
        </button>
        <button type="button" className="vt-team-btn vt-team-btn--quiet" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}
