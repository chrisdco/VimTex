import {
  acceptCompletion,
  autocompletion,
  clearSnippet,
  closeCompletion,
  completionStatus,
  hasNextSnippetField,
  hasPrevSnippetField,
  nextSnippetField,
  prevSnippetField,
  selectedCompletion,
  snippet,
  snippetCompletion,
  startCompletion,
  type CompletionContext,
  type CompletionResult,
} from "@codemirror/autocomplete";
import { Prec, type Extension } from "@codemirror/state";
import { keymap, type EditorView, type KeyBinding } from "@codemirror/view";
import { getCM } from "@replit/codemirror-vim";
import {
  findLatexCommands,
  LATEX_COMMAND_MAP,
  type LatexCommand,
} from "@/lib/latex-commands";
import type { Macro } from "@/lib/macros";
import { sharedMacros } from "@/lib/shared-macros";
import { citeCompletionSource } from "@/lib/cm-cite-completion";
import {
  editorSlashCompletionSource,
  isEditorInsertMode,
} from "@/lib/cm-editor-slash";
import { cellMove } from "@/lib/tex-cells";

const COMMAND_RE = /\\([a-zA-Z]*)$/;

function macroCommand({ name, args, body }: Macro): LatexCommand {
  return { name, template: `\\${name}${"{${}}".repeat(args)}`, detail: body };
}

/** Shared macros first; one that hides a built-in command replaces it. */
function findCommands(prefix: string): LatexCommand[] {
  const macros = sharedMacros();
  const ours = [...macros.values()].filter((m) => m.name.startsWith(prefix)).map(macroCommand);
  return ours.length === 0
    ? findLatexCommands(prefix)
    : [...ours, ...findLatexCommands(prefix).filter((cmd) => !macros.has(cmd.name))];
}

function completionOptions(prefix: string) {
  return findCommands(prefix).map((cmd) =>
    snippetCompletion(cmd.template, {
      label: `\\${cmd.name}`,
      detail: cmd.detail,
      type: "keyword",
      boost: cmd.name === prefix ? 20 : cmd.name.startsWith(prefix) ? 10 : 0,
    }),
  );
}

/** `\\lambda` typed in full: nothing is left to complete or fill in. */
function isWhole(name: string): boolean {
  return LATEX_COMMAND_MAP.get(name)?.template === `\\${name}`;
}

/** Nothing to offer but the command already typed, so the list only hides text. */
function isDone(prefix: string): boolean {
  return isWhole(prefix) && findLatexCommands(prefix).length === 1;
}

export function latexCompletionSource(
  context: CompletionContext,
): CompletionResult | null {
  const match = context.matchBefore(/\\[a-zA-Z]*/);
  if (!match) return null;
  if (match.text === "\\" && !context.explicit) return null;

  const prefix = match.text.slice(1);
  if (isDone(prefix) && !context.explicit) return null;
  const options = completionOptions(prefix);
  if (!options.length && !context.explicit) return null;

  return {
    from: match.from,
    options,
    validFor: (text) => /^\\[a-zA-Z]*$/.test(text) && !isDone(text.slice(1)),
  };
}

function commandBeforeCursor(view: EditorView): {
  from: number;
  to: number;
  name: string;
} | null {
  const head = view.state.selection.main.head;
  if (!view.state.selection.main.empty) return null;
  const before = view.state.sliceDoc(Math.max(0, head - 64), head);
  const match = before.match(COMMAND_RE);
  if (!match) return null;
  return {
    from: head - match[0].length,
    to: head,
    name: match[1] ?? "",
  };
}

function alreadyHasArgs(view: EditorView, to: number): boolean {
  const next = view.state.sliceDoc(to, Math.min(view.state.doc.length, to + 1));
  return next === "{" || next === "[";
}

function pickCommand(name: string): LatexCommand | null {
  if (!name) return null;
  const macro = sharedMacros().get(name);
  if (macro) return macroCommand(macro);
  const exact = LATEX_COMMAND_MAP.get(name);
  if (exact) return exact;
  const matches = findCommands(name);
  if (matches.length === 1) return matches[0] ?? null;
  return null;
}

function applyLatexSnippet(
  view: EditorView,
  cmd: LatexCommand,
  from: number,
  to: number,
): boolean {
  snippet(cmd.template)(view, null, from, to);
  return true;
}

function findMatchingCloseBrace(doc: string, open: number): number {
  if (doc[open] !== "{") return -1;
  let depth = 0;
  for (let i = open; i < doc.length; i += 1) {
    const ch = doc[i];
    if (ch === "\\" && i + 1 < doc.length) {
      i += 1;
      continue;
    }
    if (ch === "{") depth += 1;
    else if (ch === "}") {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

/** Innermost `{…}` pair containing the cursor (for `\frac{a}{b}` arg navigation). */
function innermostBracePair(
  doc: string,
  head: number,
): { open: number; close: number } | null {
  let best: { open: number; close: number } | null = null;
  for (let i = 0; i < doc.length; i += 1) {
    if (doc[i] !== "{") continue;
    const close = findMatchingCloseBrace(doc, i);
    if (close === -1) continue;
    if (head > i && head <= close) {
      if (!best || i > best.open) best = { open: i, close };
    }
  }
  return best;
}

const BRACE_JUMP_LOOKAHEAD = 48;

/**
 * Next cursor position when jumping through `\frac{}{}`-style arguments.
 * Returns index inside the next `{`, or just after the current `}` when done.
 */
export function findNextLatexBraceTarget(
  doc: string,
  head: number,
): number | null {
  const pair = innermostBracePair(doc, head);
  if (!pair) return null;

  const limit = Math.min(doc.length, pair.close + 1 + BRACE_JUMP_LOOKAHEAD);
  for (let i = pair.close + 1; i < limit; i += 1) {
    if (doc[i] === "{") return i + 1;
  }

  return pair.close + 1;
}

/**
 * Enter: advance snippet fields, else jump to the next `{}` or out of the
 * current brace group (e.g. `\frac{}{}` → second arg → after closing `}`).
 */
export function latexEnterJump(view: EditorView): boolean {
  // Not completionStatus: that says "pending" while an open list is updated.
  const picked = selectedCompletion(view.state)?.label;
  if (picked) {
    // `\\in` and Enter means a new line, although `\\int` is on offer too.
    const name = commandBeforeCursor(view)?.name;
    if (!name || !isWhole(name) || picked !== `\\${name}`) return false;
    closeCompletion(view);
  }
  if (!view.state.selection.main.empty) return false;

  if (hasNextSnippetField(view.state)) {
    if (nextSnippetField(view)) return true;
  }

  const head = view.state.selection.main.head;
  const jump = findNextLatexBraceTarget(view.state.doc.toString(), head);
  if (jump === null || jump === head) return false;

  view.dispatch({
    selection: { anchor: jump },
    scrollIntoView: true,
  });
  return true;
}

/**
 * Tab: accept popup → next snippet field → expand unique/exact command → out of
 * the braces → next matrix cell → indent. While writing it never leaves the editor: the keys
 * typed after it would be lost. (Esc and then Tab does leave.)
 */
export function latexTabComplete(view: EditorView): boolean {
  if (expandCommand(view)) return true;
  if (view.state.readOnly || !isEditorInsertMode(view)) return false;
  return leaveBraces(view) || moveCell(view, 1);
}

/** Out of `{…}`, or into the next one when it follows at once: `}{`, `}^{`. */
function leaveBraces(view: EditorView): boolean {
  const { main } = view.state.selection;
  if (!main.empty) return false;
  const line = view.state.doc.lineAt(main.head);
  const pair = innermostBracePair(line.text, main.head - line.from);
  if (!pair) return false;
  const next = line.text.slice(pair.close + 1).match(/^[_^]?\{/);
  const caret = line.from + pair.close + 1 + (next ? next[0].length : 0);
  view.dispatch({ selection: { anchor: caret }, scrollIntoView: true });
  return true;
}

/** Last, so a ghost suggestion can take Tab first. */
function latexIndent(view: EditorView): boolean {
  if (view.state.readOnly || !isEditorInsertMode(view)) return false;
  view.dispatch(view.state.replaceSelection("  "), {
    scrollIntoView: true,
    userEvent: "input",
  });
  return true;
}

function latexShiftTab(view: EditorView): boolean {
  if (view.state.readOnly || !isEditorInsertMode(view)) return false;
  if (hasPrevSnippetField(view.state)) return prevSnippetField(view);
  if (moveCell(view, -1)) return true;
  const { head } = view.state.selection.main;
  const line = view.state.doc.lineAt(head);
  const indent = line.text.match(/^ {1,2}/)?.[0].length ?? 0;
  if (indent > 0) {
    view.dispatch({
      changes: { from: line.from, to: line.from + indent },
      userEvent: "delete.dedent",
    });
  }
  return true;
}

function moveCell(view: EditorView, direction: 1 | -1): boolean {
  const { main } = view.state.selection;
  if (!main.empty) return false;
  const before = view.state.sliceDoc(Math.max(0, main.head - 40), main.head);
  // Right after the tag the body has not begun; its \\end is on offer there.
  if (/\\begin\{[^{}]*\}$/.test(before)) return false;
  const move = cellMove(view.state.doc.toString(), main.head, direction);
  if (!move) return false;
  view.dispatch({
    changes: { from: move.from, to: move.to, insert: move.insert },
    selection: { anchor: move.caret },
    scrollIntoView: true,
    userEvent: move.insert ? "input" : "select",
  });
  return true;
}

/**
 * Esc ends the popup and the snippet and still reaches Vim. Either one used to
 * keep it for itself, so leaving insert mode took two presses.
 */
function latexEscape(view: EditorView): boolean {
  if (!getCM(view)) return false;
  closeCompletion(view);
  clearSnippet(view);
  return false;
}

function expandCommand(view: EditorView): boolean {
  const typed = commandBeforeCursor(view);
  if (typed && isWhole(typed.name)) {
    const picked = selectedCompletion(view.state)?.label;
    if (!picked || picked === `\\${typed.name}`) {
      closeCompletion(view);
      return hasNextSnippetField(view.state) && nextSnippetField(view);
    }
  }
  if (completionStatus(view.state) === "active") {
    if (acceptCompletion(view)) return true;
  }
  if (hasNextSnippetField(view.state)) {
    return nextSnippetField(view);
  }

  const hit = typed;
  if (!hit) return false;
  if (alreadyHasArgs(view, hit.to)) return false;

  const cmd = pickCommand(hit.name);
  if (cmd) {
    return applyLatexSnippet(view, cmd, hit.from, hit.to);
  }

  const matches = findCommands(hit.name);
  if (matches.length === 0) return false;

  // Prefer the shortest name (usually the base command: frac over dfrac)
  const best = [...matches].sort(
    (a, b) => a.name.length - b.name.length || a.name.localeCompare(b.name),
  )[0];
  if (best && hit.name.length >= 2) {
    return applyLatexSnippet(view, best, hit.from, hit.to);
  }

  startCompletion(view);
  return true;
}

const latexKeyBindings: KeyBinding[] = [
  { key: "Tab", run: latexTabComplete, shift: latexShiftTab },
  { key: "Escape", run: latexEscape },
  { key: "Enter", run: latexEnterJump },
];

export type LatexCompletionOptions = {
  /** Studio-only `\cite{` keys from note-local bib/bibitem (#61). */
  citeComplete?: boolean;
};

export function createLatexCompletionExtension(
  options: LatexCompletionOptions = {},
): Extension[] {
  const override = [
    ...(options.citeComplete ? [citeCompletionSource] : []),
    editorSlashCompletionSource,
    latexCompletionSource,
  ];
  return [
    // First, so they see Tab, Enter and Esc before the popup's own keys.
    Prec.highest(keymap.of(latexKeyBindings)),
    Prec.high(keymap.of([{ key: "Tab", run: latexIndent }])),
    autocompletion({
      override,
      activateOnTyping: true,
      defaultKeymap: true,
      icons: false,
      interactionDelay: 0,
      optionClass: () => "vt-latex-option",
    }),
  ];
}

/** Default (Forge / no cite): slash + LaTeX command completion. */
export const latexCompletionExtension = createLatexCompletionExtension();
