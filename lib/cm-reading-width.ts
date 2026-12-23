import { Prec, RangeSetBuilder, StateField } from "@codemirror/state";
import type { EditorState, Extension } from "@codemirror/state";
import { Decoration, type DecorationSet, EditorView } from "@codemirror/view";
import { equationCommentAt, isEquationOpen } from "./reading-lines";

const equationLine = Decoration.line({ class: "cm-reading-equation" });
const besideEquation = Decoration.mark({
  class: "cm-reading-comment",
  // Text typed at the end of the line joins the comment at once.
  inclusiveEnd: true,
});

function build(state: EditorState): DecorationSet {
  const builder = new RangeSetBuilder<Decoration>();
  const caret = state.selection.main.head;
  for (let n = 1; n <= state.doc.lines; n += 1) {
    const line = state.doc.line(n);
    const eq = equationCommentAt(line.text, line.from);
    // While its TeX is open the line stays an ordinary line of source.
    if (!eq || isEquationOpen(eq, caret)) continue;
    builder.add(eq.lineFrom, eq.lineFrom, equationLine);
    builder.add(eq.mathTo, eq.to, besideEquation);
  }
  return builder.finish();
}

const comments = StateField.define<DecorationSet>({
  create: build,
  update: (value, tr) =>
    tr.docChanged || tr.selection ? build(tr.state) : value,
  provide: (field) => EditorView.decorations.from(field),
});

const theme = EditorView.theme({
  // The page is centred, with the line numbers right beside it.
  ".cm-scroller": { justifyContent: "center" },
  ".cm-content": { flex: "0 1 47rem", minWidth: "0" },
  "@media (min-width: 768px)": {
    ".cm-content": { paddingTop: "40px" },
    ".cm-reading-equation": { display: "flex", alignItems: "center" },
    // An empty column on the left keeps the equation in the middle of the page.
    // It gives way first when the equation is wide.
    ".cm-reading-equation::before": { content: '""', flex: "0 1000 11.5rem" },
    ".cm-reading-equation > .cm-math-display": {
      flex: "1 1 auto",
      minWidth: "0",
      overflowX: "auto",
      overflowY: "hidden",
    },
    ".cm-reading-comment": {
      flex: "0 0 11.5rem",
      minWidth: "0",
      // Wrapped lines start under the % sign, after the usual two spaces.
      paddingLeft: "2ch",
      textIndent: "-2ch",
    },
  },
  "@media (max-width: 767px)": {
    ".cm-reading-equation": { textAlign: "center" },
  },
  ".cm-reading-comment": {
    fontSize: "0.9em",
    lineHeight: "1.45",
  },
});

/** Studio Live view at a readable width, with comments beside equations. */
export function readingWidthExtension(): Extension {
  // In CodeMirror the lowest precedence mark is the outermost element. The
  // comment must hold its syntax colours and carets, so it is one column.
  return [Prec.lowest(comments), theme];
}
