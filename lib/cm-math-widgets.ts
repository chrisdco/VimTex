import {
  Decoration,
  type DecorationSet,
  EditorView,
  ViewPlugin,
  WidgetType,
} from "@codemirror/view";
import {
  type EditorState,
  type Extension,
  RangeSetBuilder,
  StateEffect,
  StateField,
} from "@codemirror/state";
import { findMathAtCursor, parseDraft, renderMathToHtml } from "./render-note";
import { subscribeSharedMacros } from "./shared-macros";

class MathWidget extends WidgetType {
  constructor(
    readonly tex: string,
    readonly display: boolean,
    readonly html: string,
    readonly hasError: boolean,
  ) {
    super();
  }

  eq(other: MathWidget): boolean {
    return (
      this.tex === other.tex &&
      this.display === other.display &&
      this.html === other.html
    );
  }

  toDOM(): HTMLElement {
    const el = document.createElement(this.display ? "div" : "span");
    el.className = `cm-math-widget${this.display ? " cm-math-display" : ""}${
      this.hasError ? " cm-math-error" : ""
    }`;
    el.innerHTML = this.html;
    el.setAttribute("aria-hidden", "true");
    return el;
  }

  ignoreEvent(): boolean {
    return true;
  }
}

function buildDecorations(state: EditorState): DecorationSet {
  const builder = new RangeSetBuilder<Decoration>();
  const text = state.doc.toString();
  const cursor = state.selection.main.head;
  const active = findMathAtCursor(text, cursor);

  const mathSegs = parseDraft(text)
    .filter((seg) => seg.type === "math")
    .sort((a, b) => a.from - b.from);

  let lastTo = 0;

  for (const seg of mathSegs) {
    if (seg.type !== "math") continue;
    if (seg.from >= seg.to) continue;
    if (active && active.from === seg.from && active.to === seg.to) {
      continue;
    }

    const multiline = text.slice(seg.from, seg.to).includes("\n");
    // Multi-line *inline* `\(...\)` replaces are fragile in CM; skip those.
    // Multi-line *display* `\[...\]` uses a block widget (must come from a
    // StateField — ViewPlugin cannot provide block decorations).
    if (multiline && !seg.display) {
      continue;
    }
    if (seg.from < lastTo) continue;

    const { html, error } = renderMathToHtml(seg.content, seg.display, {
      displaystyle: !seg.display,
    });

    builder.add(
      seg.from,
      seg.to,
      Decoration.replace({
        widget: new MathWidget(
          seg.content,
          seg.display,
          html,
          Boolean(error),
        ),
        inclusive: false,
        block: multiline && seg.display,
      }),
    );
    lastTo = seg.to;
  }

  return builder.finish();
}

const macrosChanged = StateEffect.define<null>();

/** Draws the equations again when the shared macros change. */
const followSharedMacros = ViewPlugin.define((view) => ({
  destroy: subscribeSharedMacros(() => view.dispatch({ effects: macrosChanged.of(null) })),
}));

/**
 * Live/Realtime math widgets. StateField (not ViewPlugin) so multi-line
 * display `\[...\]` can use block decorations without crashing CM/Yjs updates.
 */
const mathWidgetField = StateField.define<DecorationSet>({
  create(state) {
    return buildDecorations(state);
  },
  update(deco, tr) {
    if (tr.docChanged || tr.effects.some((e) => e.is(macrosChanged))) {
      return buildDecorations(tr.state);
    }
    if (tr.selection) {
      // Moving the caret only matters when it enters or leaves an equation.
      const text = tr.state.doc.toString();
      const before = findMathAtCursor(text, tr.startState.selection.main.head);
      const after = findMathAtCursor(text, tr.state.selection.main.head);
      if (before !== after) return buildDecorations(tr.state);
    }
    return deco;
  },
  provide: (field) => EditorView.decorations.from(field),
});

export const mathInlineWidgets: Extension = [mathWidgetField, followSharedMacros];
