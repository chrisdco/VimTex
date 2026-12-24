import type { Range } from "@codemirror/state";
import {
  Decoration,
  type DecorationSet,
  type EditorView,
  ViewPlugin,
  type ViewUpdate,
} from "@codemirror/view";
import { textOf } from "./live-panes";
import { draftEmphasisIn } from "./render-note";

const BODY = {
  strong: Decoration.mark({ class: "cm-noteStrong" }),
  em: Decoration.mark({ class: "cm-noteEm" }),
};
const HIDDEN = Decoration.replace({});

/** The lines with a caret on them, which show their marks. */
function caretLines({ state }: EditorView): Set<number> {
  return new Set(
    state.selection.ranges.map(({ head }) => state.doc.lineAt(head).from),
  );
}

/** Only what is on screen: cost stays flat however long the note gets. */
function build(view: EditorView, open: Set<number>): DecorationSet {
  const found = draftEmphasisIn(textOf(view));
  const out: Range<Decoration>[] = [];
  let next = 0;
  for (const { from, to } of view.visibleRanges) {
    for (; next < found.length && found[next]!.from < to; next += 1) {
      const mark = found[next]!;
      if (mark.to <= from) continue;
      out.push(BODY[mark.kind].range(mark.bodyFrom, mark.bodyTo));
      if (open.has(view.state.doc.lineAt(mark.from).from)) continue;
      out.push(HIDDEN.range(mark.from, mark.bodyFrom));
      out.push(HIDDEN.range(mark.bodyTo, mark.to));
    }
  }
  return Decoration.set(out, true);
}

/** Live view: bold and italic words, their marks shown only beside a caret. */
export const emphasisInEditor = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    private open: Set<number>;

    constructor(view: EditorView) {
      this.open = caretLines(view);
      this.decorations = build(view, this.open);
    }

    update({ view, docChanged, viewportChanged, selectionSet }: ViewUpdate) {
      if (!docChanged && !viewportChanged && !selectionSet) return;
      const open = caretLines(view);
      const moved =
        open.size !== this.open.size || [...open].some((at) => !this.open.has(at));
      if (!docChanged && !viewportChanged && !moved) return;
      this.open = open;
      this.decorations = build(view, open);
    }
  },
  { decorations: (plugin) => plugin.decorations },
);
