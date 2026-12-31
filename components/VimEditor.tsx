"use client";

import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useRef,
} from "react";
import { Compartment, EditorState, Prec } from "@codemirror/state";
import {
  EditorView,
  keymap,
  highlightActiveLine,
  drawSelection,
} from "@codemirror/view";
import { defaultKeymap } from "@codemirror/commands";
import { CodeMirror, getCM, vim, Vim } from "@replit/codemirror-vim";
import * as Y from "yjs";
import { yUndoManagerKeymap } from "y-codemirror.next";
import { mathInlineWidgets } from "@/lib/cm-math-widgets";
import { copySketches } from "@/lib/cm-sketch-clipboard";
import { collabExtension } from "@/lib/cm-remote-carets";
import { liveSketches } from "@/lib/cm-sketches";
import { emphasisInEditor } from "@/lib/cm-emphasis";
import { readingWidthExtension } from "@/lib/cm-reading-width";
import { editorPlaceholder } from "@/lib/cm-placeholder";
import { createLatexCompletionExtension } from "@/lib/cm-latex-completion";
import { latexHighlightExtension } from "@/lib/cm-latex-highlight";
import { ghostTextExtension } from "@/lib/cm-ghost-text";
import { writingExtension } from "@/lib/cm-writing";
import { isWriting } from "@/lib/writing-spot";
import { textOf } from "@/lib/live-panes";
import { aiDiffExtension, setAiDiffLines } from "@/lib/cm-ai-diff";
import { commentMarksExtension } from "@/lib/cm-comments";
import {
  createLineNumberCompartment,
  lineNumberExtensions,
} from "@/lib/cm-line-numbers";
import { useWorkspace } from "@/components/workspace/WorkspaceContext";
import {
  SNIPPET_CURSOR,
  SNIPPET_SEL_CLOSE,
  SNIPPET_SEL_OPEN,
} from "@/lib/snippets";
import { runCommentAction } from "@/lib/ui-events";
import { EDITOR_PLACEHOLDER } from "@/lib/starter-content";
import type { VimMode } from "@/lib/types";
import {
  extractSurroundingLines,
  type EditorContextSnapshot,
} from "@/lib/ai-chat-context";
import { findEquationScope } from "@/lib/render-note";

export type VimEditorHandle = {
  focus: () => void;
  /**
   * Insert a snippet template at the cursor, honoring SNIPPET_CURSOR /
   * SNIPPET_SEL_* markers from lib/snippets.
   */
  insertSnippet: (template: string) => void;
  /** Snapshot for AI chat context (#57). Null if the editor is not mounted. */
  getEditorContext: () => EditorContextSnapshot | null;
  /** Move caret to a 1-based line and scroll it into view (#56). */
  jumpToLine: (line: number) => void;
  /** Select an absolute document range (for equation-scoped AI #83). */
  selectRange: (from: number, to: number) => void;
  /** Highlight 1-based lines for a pending AI edit (#88); pass [] to clear. */
  setAiDiffLines: (lines: readonly number[]) => void;
};

type VimEditorProps = {
  /** When false, plain CodeMirror keybindings (no Vim). Default true. */
  vimEnabled?: boolean;
  /** Render KaTeX inline widgets in the editor. Default true. */
  inlineMath?: boolean;
  /** Centred page with comments beside equations (needs inlineMath). */
  readingWidth?: boolean;
  /** Show relative line numbers in the gutter (default true). */
  relativeLineNumbers?: boolean;
  /** Show empty-editor placeholder. Default true. */
  showPlaceholder?: boolean;
  /** Studio ghost-text completions (#55). Default false. */
  ghostText?: boolean;
  /** Studio `\cite{` completion from note bib/bibitem (#61). Default false. */
  citeComplete?: boolean;
  /** Pending AI edit gutter / line marks (#88). Default false. */
  aiDiff?: boolean;
  /** Asked when the editor appears; without it the editor always takes focus. */
  mayTakeFocus?: () => boolean;
  onVimModeChange: (mode: VimMode) => void;
  /** Fires when the main selection or equation-under-caret scope changes (#28/#83). */
  onSelectionRangeChange?: (state: {
    hasRange: boolean;
    hasEquation: boolean;
    /** Viewport coords under the selection bottom, past the gutter. */
    anchor: { top: number; left: number } | null;
  }) => void;
};

const vimTexTheme = EditorView.theme(
  {
    "&": {
      backgroundColor: "transparent",
      color: "var(--ink)",
      height: "100%",
    },
    ".cm-content": {
      caretColor: "var(--ink)",
      fontFamily: "var(--font-geist-mono), ui-monospace, monospace",
    },
    "&.cm-focused .cm-cursor": {
      borderLeftColor: "var(--ink)",
    },
    "&.cm-focused .cm-selectionBackground, .cm-selectionBackground": {
      backgroundColor: "color-mix(in srgb, var(--ink) 18%, transparent)",
    },
    ".cm-gutters": {
      backgroundColor: "transparent",
      color: "var(--mute)",
      borderRight: "1px solid var(--hairline)",
    },
    ".cm-activeLineGutter": {
      backgroundColor: "transparent",
    },
    ".cm-activeLine": {
      backgroundColor: "transparent",
    },
  },
  { dark: true },
);

/** Remote peer cursor/selection labels, matched to the app's design tokens. */
const remoteSelectionTheme = EditorView.theme({
  ".cm-ySelectionInfo": {
    fontFamily: "var(--font-geist-mono), ui-monospace, monospace",
    fontSize: "10px",
    fontWeight: "600",
    lineHeight: "1.6",
    borderRadius: "4px",
    paddingLeft: "5px",
    paddingRight: "5px",
    top: "-1.45em",
    boxShadow: "0 1px 4px rgba(0, 0, 0, 0.35)",
  },
  // No room above the first line: hang the label below it.
  ".cm-line:first-child .cm-ySelectionInfo": { top: "1.5em" },
  ".cm-ySelectionCaret": {
    borderLeftWidth: "1.5px",
    borderRightWidth: "1.5px",
  },
  ".cm-ySelectionCaretDot": {
    border: "1px solid var(--canvas)",
    width: "0.42em",
    height: "0.42em",
    top: "-0.24em",
    left: "-0.24em",
  },
});

/** Active Y.UndoManager for the live editor — used by Vim chord maps. */
let activeUndoManager: Y.UndoManager | null = null;

let vimCommentsWired = false;
/** `gc` comments on the selection, equation or line; `]c` and `[c` move. */
function wireVimComments(): void {
  if (vimCommentsWired) return;
  vimCommentsWired = true;
  Vim.defineAction("vtComment", (cm) => {
    // The range is read before this returns, so visual mode can end.
    runCommentAction({ type: "add" });
    if (cm.state.vim?.visualMode) Vim.exitVisualMode(cm);
  });
  Vim.defineAction("vtNextComment", () => runCommentAction({ type: "next" }));
  Vim.defineAction("vtPreviousComment", () =>
    runCommentAction({ type: "previous" }),
  );
  Vim.mapCommand("gc", "action", "vtComment", {}, { context: "normal" });
  Vim.mapCommand("gc", "action", "vtComment", {}, { context: "visual" });
  Vim.mapCommand("]c", "action", "vtNextComment", {}, { context: "normal" });
  Vim.mapCommand("[c", "action", "vtPreviousComment", {}, { context: "normal" });
}

let vimUndoWired = false;
function wireVimUndoRedo(): void {
  if (vimUndoWired) return;
  vimUndoWired = true;
  Vim.defineAction("yUndo", () => {
    activeUndoManager?.undo();
  });
  Vim.defineAction("yRedo", () => {
    activeUndoManager?.redo();
  });
  for (const ctx of ["normal", "insert", "visual"] as const) {
    Vim.mapCommand("<C-S-z>", "action", "yRedo", {}, { context: ctx });
    Vim.mapCommand("<D-S-z>", "action", "yRedo", {}, { context: ctx });
    Vim.mapCommand("<C-z>", "action", "yUndo", {}, { context: ctx });
    Vim.mapCommand("<D-z>", "action", "yUndo", {}, { context: ctx });
  }
}

export const VimEditor = forwardRef<VimEditorHandle, VimEditorProps>(
  function VimEditor(
    {
      vimEnabled = true,
      inlineMath = true,
      readingWidth = false,
      relativeLineNumbers = true,
      showPlaceholder = true,
      ghostText = false,
      citeComplete = false,
      aiDiff = false,
      onVimModeChange,
      onSelectionRangeChange,
      mayTakeFocus,
    },
    ref,
  ) {
    const workspace = useWorkspace();
    const hostRef = useRef<HTMLDivElement>(null);
    const viewRef = useRef<EditorView | null>(null);
    const inlineMathRef = useRef(new Compartment());
    const readingWidthRef = useRef(new Compartment());
    const lineNumberCompartmentRef = useRef(createLineNumberCompartment());
    const onVimModeChangeRef = useRef(onVimModeChange);
    const onSelectionRangeChangeRef = useRef(onSelectionRangeChange);
    const mayTakeFocusRef = useRef(mayTakeFocus);

    onVimModeChangeRef.current = onVimModeChange;
    onSelectionRangeChangeRef.current = onSelectionRangeChange;
    mayTakeFocusRef.current = mayTakeFocus;

    useImperativeHandle(ref, () => ({
      focus: () => {
        viewRef.current?.focus();
      },
      jumpToLine: (line) => {
        const view = viewRef.current;
        if (!view) return;
        const doc = view.state.doc;
        const target = Math.max(1, Math.min(Math.floor(line), doc.lines));
        const lineObj = doc.line(target);
        view.dispatch({
          selection: { anchor: lineObj.from },
          effects: EditorView.scrollIntoView(lineObj.from, { y: "center" }),
        });
        view.focus();
      },
      selectRange: (from, to) => {
        const view = viewRef.current;
        if (!view) return;
        const docLen = view.state.doc.length;
        const a = Math.max(0, Math.min(from, docLen));
        const b = Math.max(0, Math.min(to, docLen));
        view.dispatch({
          selection: { anchor: a, head: b },
          effects: EditorView.scrollIntoView(a, { y: "nearest" }),
        });
        view.focus();
      },
      getEditorContext: () => {
        const view = viewRef.current;
        if (!view) return null;
        const text = view.state.doc.toString();
        const sel = view.state.selection.main;
        const caretOffset = sel.head;
        const line = view.state.doc.lineAt(caretOffset);
        const from = Math.min(sel.from, sel.to);
        const to = Math.max(sel.from, sel.to);
        return {
          text,
          selection: from !== to ? text.slice(from, to) : "",
          selectionFrom: from,
          selectionTo: to,
          caret: {
            offset: caretOffset,
            line: line.number,
            column: caretOffset - line.from + 1,
          },
          surrounding: extractSurroundingLines(text, from, to),
        };
      },
      insertSnippet: (template) => {
        const view = viewRef.current;
        if (!view || workspace?.readOnly) return;
        const markerPattern = /[\uE000\uE001\uE002]/g;
        const sel = view.state.selection.main;
        const stripped = template.replace(markerPattern, "");
        const idxBefore = (n: number) =>
          template.slice(0, n).replace(markerPattern, "").length;

        const cursorIdx = template.indexOf(SNIPPET_CURSOR);
        const selOpenIdx = template.indexOf(SNIPPET_SEL_OPEN);
        const selCloseIdx = template.indexOf(SNIPPET_SEL_CLOSE);

        let anchor = sel.from + stripped.length;
        let head: number | undefined;
        if (cursorIdx >= 0) {
          anchor = sel.from + idxBefore(cursorIdx);
        } else if (selOpenIdx >= 0 && selCloseIdx > selOpenIdx) {
          anchor = sel.from + idxBefore(selCloseIdx);
          head = sel.from + idxBefore(selOpenIdx);
        }

        view.dispatch({
          changes: {
            from: sel.from,
            to: sel.to,
            insert: stripped,
          },
          selection: { anchor, head },
          scrollIntoView: true,
        });
        view.focus();
      },
      setAiDiffLines: (lines) => {
        const view = viewRef.current;
        if (!view) return;
        setAiDiffLines(view, lines);
      },
    }));

    useEffect(() => {
      const host = hostRef.current;
      if (!host || !workspace) return;

      const { ytext, provider, undoManager: um } = workspace;

      wireVimUndoRedo();
      wireVimComments();
      activeUndoManager = um;

      const prevUndo = CodeMirror.commands.undo;
      const prevRedo = CodeMirror.commands.redo;
      const runYUndo = () => {
        um.undo();
        return true;
      };
      const runYRedo = () => {
        um.redo();
        return true;
      };
      CodeMirror.commands.undo = (cm) => {
        if (viewRef.current && cm.cm6 === viewRef.current) {
          runYUndo();
          return;
        }
        prevUndo?.(cm);
      };
      CodeMirror.commands.redo = (cm) => {
        if (viewRef.current && cm.cm6 === viewRef.current) {
          runYRedo();
          return;
        }
        prevRedo?.(cm);
      };

      const yUndoKeys = Prec.highest(
        keymap.of([
          { key: "Mod-z", run: runYUndo, preventDefault: true },
          { key: "Mod-y", run: runYRedo, preventDefault: true },
          { key: "Mod-Shift-z", run: runYRedo, preventDefault: true },
          ...yUndoManagerKeymap,
        ]),
      );

      const state = EditorState.create({
        doc: ytext.toString(),
        extensions: [
          ...(vimEnabled
            ? [
                vim(),
                // Vim's block mode (Ctrl-v) is one selection per line. Only
                // Vim gets several: a Ctrl-click still just moves the caret.
                EditorState.allowMultipleSelections.of(true),
                EditorView.clickAddsSelectionRange.of(() => false),
              ]
            : []),
          lineNumberCompartmentRef.current.of(
            lineNumberExtensions(relativeLineNumbers),
          ),
          highlightActiveLine(),
          drawSelection(),
          yUndoKeys,
          ...createLatexCompletionExtension({ citeComplete }),
          ...latexHighlightExtension,
          ...(ghostText ? ghostTextExtension() : []),
          ...(aiDiff ? aiDiffExtension() : []),
          commentMarksExtension,
          keymap.of(defaultKeymap),
          vimTexTheme,
          remoteSelectionTheme,
          EditorView.lineWrapping,
          copySketches,
          collabExtension(ytext, provider.awareness, um),
          ...(workspace.readOnly
            ? []
            : [writingExtension({ ytext, undoManager: um })]),
          ...(workspace.readOnly
            ? [EditorState.readOnly.of(true), EditorView.editable.of(false)]
            : []),
          inlineMathRef.current.of(inlineMath ? [mathInlineWidgets, emphasisInEditor, liveSketches] : []),
          readingWidthRef.current.of(
            readingWidth ? readingWidthExtension() : [],
          ),
          ...(showPlaceholder ? editorPlaceholder(EDITOR_PLACEHOLDER) : []),
          EditorView.updateListener.of((update) => {
            if (
              !update.selectionSet &&
              !update.docChanged &&
              !update.geometryChanged
            ) {
              return;
            }
            publishSelectionAnchor(update.view);
          }),
        ],
      });

      const view = new EditorView({
        state,
        parent: host,
      });
      viewRef.current = view;

      /** Viewport coords under the lowest selected line, past gutters. */
      function publishSelectionAnchor(v: EditorView) {
        const sel = v.state.selection.main;
        const hasRange = sel.from !== sel.to;
        // Not while writing: the bar would cover the next line, and jump along
        // with every equation. It is there once the caret comes back to one.
        const hasEquation =
          (hasRange || !isWriting()) &&
          Boolean(findEquationScope(textOf(v), sel.from, sel.to));
        if (!hasRange && !hasEquation) {
          // Nothing to anchor. React bails out on unchanged values, so plain
          // caret moves and scrolling don't re-render the shell.
          onSelectionRangeChangeRef.current?.({
            hasRange,
            hasEquation,
            anchor: null,
          });
          return;
        }
        const from = Math.min(sel.from, sel.to);
        const to = Math.max(sel.from, sel.to);
        // lineBlockAt works even when the range end is scrolled out of view
        // (coordsAtPos returns null then, which stuck the bar to the top).
        const startBlock = v.lineBlockAt(from);
        const endBlock = v.lineBlockAt(to);
        const docBottom = Math.max(startBlock.bottom, endBlock.bottom);
        const gutters = v.dom.querySelector(".cm-gutters");
        const contentLeft = gutters
          ? gutters.getBoundingClientRect().right + 8
          : v.contentDOM.getBoundingClientRect().left + 4;
        onSelectionRangeChangeRef.current?.({
          hasRange,
          hasEquation,
          anchor: {
            top: v.documentTop + docBottom + 14,
            left: contentLeft,
          },
        });
      }

      const onScroll = () => publishSelectionAnchor(view);
      view.scrollDOM.addEventListener("scroll", onScroll, { passive: true });

      const groupMs = um.captureTimeout;
      const onMode = (e: { mode?: string }) => {
        if (e?.mode) {
          // Vim undoes an insert as one step, however long the pauses in it.
          const inserting = /^(ins|rep)/.test(e.mode);
          um.captureTimeout = inserting ? Infinity : groupMs;
          if (!inserting) um.stopCapturing();
          onVimModeChangeRef.current(e.mode);
        }
      };
      const cm = vimEnabled ? getCM(view) : null;
      // Yjs groups edits made within 500 ms. End the group after every
      // normal-mode command so `u` takes back one command, not several.
      const onCommandDone = () => {
        if (!cm?.state.vim?.insertMode) um.stopCapturing();
      };
      if (vimEnabled) {
        cm?.on("vim-mode-change", onMode);
        cm?.on("vim-command-done", onCommandDone);
      } else {
        onVimModeChangeRef.current("normal");
      }
      requestAnimationFrame(() => {
        if (mayTakeFocusRef.current?.() ?? true) view.focus();
      });

      return () => {
        view.scrollDOM.removeEventListener("scroll", onScroll);
        if (vimEnabled) {
          cm?.off("vim-mode-change", onMode);
          cm?.off("vim-command-done", onCommandDone);
        }
        CodeMirror.commands.undo = prevUndo;
        CodeMirror.commands.redo = prevRedo;
        um.captureTimeout = groupMs;
        if (activeUndoManager === um) activeUndoManager = null;
        view.destroy();
        viewRef.current = null;
      };
      // Remount when the workspace (room/collab), Vim binding, or ghost-text gate changes.
      // inlineMath/relativeLineNumbers/showPlaceholder reconfigure via
      // compartments/placeholder below — no view remount needed.
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [workspace, vimEnabled, ghostText, citeComplete, aiDiff]);

    useEffect(() => {
      const view = viewRef.current;
      if (!view) return;
      view.dispatch({
        effects: inlineMathRef.current.reconfigure(
          inlineMath ? [mathInlineWidgets, emphasisInEditor, liveSketches] : [],
        ),
      });
    }, [inlineMath]);

    useEffect(() => {
      viewRef.current?.dispatch({
        effects: readingWidthRef.current.reconfigure(
          readingWidth ? readingWidthExtension() : [],
        ),
      });
    }, [readingWidth]);

    useEffect(() => {
      const view = viewRef.current;
      const compartment = lineNumberCompartmentRef.current;
      if (!view) return;
      view.dispatch({
        effects: compartment.reconfigure(
          lineNumberExtensions(relativeLineNumbers),
        ),
      });
    }, [relativeLineNumbers]);

    return <div ref={hostRef} className="h-full min-h-0 w-full" />;
  },
);
