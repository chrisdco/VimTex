import { RangeSet, StateEffect, StateField, type Extension } from "@codemirror/state";
import {
  Decoration,
  EditorView,
  GutterMarker,
  ViewPlugin,
  gutter,
  type DecorationSet,
} from "@codemirror/view";
import { commentEditor, setCommentEditor } from "./comments/editor";
import { runCommentAction } from "./ui-events";

/**
 * Marks commented text in the editor. Only drawing lives here: which text is
 * commented comes from components/comments, loaded once a room has comments.
 */

export type CommentMark = { id: string; from: number; to: number; active: boolean };

const setMarks = StateEffect.define<readonly CommentMark[]>();

class CommentGutterMarker extends GutterMarker {
  readonly id: string;
  constructor(id: string) {
    super();
    this.id = id;
  }
  eq(other: CommentGutterMarker): boolean {
    return other.id === this.id;
  }
  toDOM(): HTMLElement {
    const el = document.createElement("div");
    el.className = "cm-comment-marker";
    el.dataset.comment = this.id;
    el.title = "Open the comment on this line";
    return el;
  }
}

type Marks = { text: DecorationSet; gutter: RangeSet<GutterMarker> };

const marksField = StateField.define<Marks>({
  create: () => ({ text: Decoration.none, gutter: RangeSet.empty }),
  update(value, tr) {
    for (const effect of tr.effects) {
      if (!effect.is(setMarks)) continue;
      const { doc } = tr.state;
      const marks = effect.value.filter((m) => m.from < m.to && m.to <= doc.length);
      const lines = new Map<number, string>();
      for (const m of marks) {
        const at = doc.lineAt(m.from).from;
        if (!lines.has(at) || m.active) lines.set(at, m.id);
      }
      return {
        text: Decoration.set(
          marks.map((m) =>
            Decoration.mark({
              class: m.active ? "cm-comment cm-comment--active" : "cm-comment",
              attributes: { "data-comment": m.id },
            }).range(m.from, m.to),
          ),
          true,
        ),
        gutter: RangeSet.of(
          [...lines].map(([at, id]) => new CommentGutterMarker(id).range(at)),
          true,
        ),
      };
    }
    if (!tr.docChanged) return value;
    return {
      text: value.text.map(tr.changes),
      gutter: value.gutter.map(tr.changes),
    };
  },
  provide: (field) => EditorView.decorations.from(field, (marks) => marks.text),
});

function commentOf(event: Event): string | null {
  const el = (event.target as Element | null)?.closest?.<HTMLElement>("[data-comment]");
  return el?.dataset.comment || null;
}

const registerView = ViewPlugin.define((view) => {
  // Not during construction: the view can't take updates yet.
  queueMicrotask(() => setCommentEditor(view));
  return {
    destroy() {
      queueMicrotask(() => {
        if (commentEditor() === view) setCommentEditor(null);
      });
    },
  };
});

export function drawCommentMarks(view: EditorView, marks: readonly CommentMark[]): void {
  view.dispatch({ effects: setMarks.of(marks) });
}

export const commentMarksExtension: Extension = [
  marksField,
  registerView,
  // Without markers a gutter takes no room.
  gutter({
    class: "cm-comment-gutter",
    markers: (view) => view.state.field(marksField).gutter,
    domEventHandlers: {
      mousedown: (_view, _line, event) => {
        const id = commentOf(event);
        if (!id) return false;
        event.preventDefault();
        runCommentAction({ type: "open", id });
        return true;
      },
    },
  }),
  EditorView.domEventHandlers({
    click: (event) => {
      const id = commentOf(event);
      if (id) runCommentAction({ type: "show", id });
      return false;
    },
  }),
  EditorView.baseTheme({
    ".cm-comment": {
      backgroundColor: "color-mix(in srgb, var(--warning) 14%, transparent)",
      borderBottom: "1px solid color-mix(in srgb, var(--warning) 70%, transparent)",
    },
    ".cm-comment--active": {
      backgroundColor: "color-mix(in srgb, var(--warning) 32%, transparent)",
    },
    ".cm-comment-gutter .cm-gutterElement": {
      display: "flex",
    },
    ".cm-comment-marker": {
      boxSizing: "border-box",
      width: "9px",
      height: "8px",
      // Beside the first row of a wrapped line.
      margin: "6px 4px 0",
      border: "1.5px solid var(--warning)",
      borderRadius: "3px 3px 3px 0",
      cursor: "pointer",
      position: "relative",
    },
    // A finger needs more room than the drawing takes.
    ".cm-comment-marker::after": {
      content: '""',
      position: "absolute",
      inset: "-9px -8px",
    },
  }),
];
