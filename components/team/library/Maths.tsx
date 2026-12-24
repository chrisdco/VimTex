"use client";

import { memo } from "react";
import { sameMacro, type Macro, type MacroSet } from "@/lib/macros";
import { isBuiltInCommand, renderMathWith } from "@/lib/render-note";

/** What to show for a macro: itself, with letters for its arguments. */
export function sampleOf({ name, args }: Pick<Macro, "name" | "args">): string {
  return `\\${name}${[..."xyzabcdef"].slice(0, args).map((c) => `{${c}}`).join("")}`;
}

export const Maths = memo(function Maths({
  tex,
  macros,
  display = false,
}: {
  tex: string;
  macros: MacroSet;
  display?: boolean;
}) {
  const { html, error } = renderMathWith(tex, macros, display);
  return error ? (
    <span className="vt-lib-broken" title={error}>
      Can&rsquo;t be shown
    </span>
  ) : (
    <span dangerouslySetInnerHTML={{ __html: html }} />
  );
});

/** A macro before and after, drawn, and in writing when the drawings may look alike. */
export function MacroChange({
  before,
  after,
  was,
  is,
}: {
  before: Macro | null;
  after: Macro | null;
  /** All macros on either side. */
  was: MacroSet;
  is: MacroSet;
}) {
  const same = before !== null && after !== null && sameMacro(before, after);
  return (
    <span className="vt-lib-change">
      {before && !same ? <Maths tex={sampleOf(before)} macros={was} /> : null}
      {before && after && !same ? (
        <span role="img" aria-label="to">
          →
        </span>
      ) : null}
      {after ? <Maths tex={sampleOf(after)} macros={is} /> : null}
      {before && after && !same ? (
        <small>
          <code>{before.body}</code> to <code>{after.body}</code>
        </small>
      ) : null}
    </span>
  );
}

const NO_MACROS: MacroSet = new Map();

export type MacroWarning = { text: string; builtIn?: string };

/** What a change would do to notes and to other macros. Nothing here blocks saving. */
export function macroWarnings(
  draft: Macro,
  before: Macro | null,
  library: MacroSet,
): MacroWarning[] {
  const warnings: MacroWarning[] = [];
  const next = new Map(library).set(draft.name, draft);
  const sample = sampleOf(draft);
  const drawn = renderMathWith(sample, next);
  if (drawn.error) {
    warnings.push({ text: `Notes can't show this yet. ${drawn.error.split(" at position ")[0]}.` });
  } else if (!before && isBuiltInCommand(draft.name)) {
    const own = renderMathWith(sample, NO_MACROS);
    // The same thing under the same name, such as \R, is no reason to warn.
    if (own.html !== drawn.html) {
      warnings.push({
        text: `\\${draft.name} is already a LaTeX command. In team rooms yours takes its place.`,
        ...(own.error ? {} : { builtIn: sample }),
      });
    }
  }
  if (before && before.args !== draft.args) {
    warnings.push({
      text: `Notes that already use \\${draft.name} give it ${count(before.args)}. They need to be changed by hand.`,
    });
  }
  const broken = [...library.values()].filter(
    (m) =>
      m.name !== draft.name &&
      !renderMathWith(sampleOf(m), library).error &&
      renderMathWith(sampleOf(m), next).error,
  );
  if (broken.length > 0) {
    warnings.push({
      text: `${broken.map((m) => `\\${m.name}`).join(", ")} would stop working.`,
    });
  }
  return warnings;
}

function count(args: number): string {
  return args === 0 ? "no arguments" : args === 1 ? "1 argument" : `${args} arguments`;
}
