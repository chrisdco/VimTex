import { StateEffect, StateField, type EditorState, type Extension } from "@codemirror/state";
import {
  Decoration,
  type DecorationSet,
  EditorView,
  ViewPlugin,
  WidgetType,
} from "@codemirror/view";
import { findMathAtCursor } from "./render-note";
import { SKETCH_HEIGHT, SKETCH_WIDTH, sketchBlockHtml, sketchIdOf } from "./sketch";
import {
  canEditSketches,
  openSketch,
  readSketch,
  subscribeSketches,
} from "./sketch-store";

/** As in sketch.css. */
const MAX_WIDTH = 560;
/** The editor leaves about a line above and below. */
const PADDING = 40;
const EMPTY_HEIGHT = 66;

function parse(html: string): Element {
  const template = document.createElement("template");
  template.innerHTML = html;
  return template.content.firstElementChild!;
}

class SketchWidget extends WidgetType {
  constructor(
    readonly id: string,
    readonly html: string,
  ) {
    super();
  }

  eq(other: SketchWidget): boolean {
    return this.html === other.html && this.id === other.id;
  }

  /** Lines off screen are not measured, so scrolling needs a good guess. */
  get estimatedHeight(): number {
    const drawn = this.html.includes("<svg");
    const height = drawn ? (MAX_WIDTH * SKETCH_HEIGHT) / SKETCH_WIDTH : EMPTY_HEIGHT;
    return height + PADDING;
  }

  toDOM(): HTMLElement {
    const el = document.createElement("div");
    el.className = "cm-sketch-widget";
    el.append(parse(this.html));
    el.addEventListener("click", (event) => {
      const edit = (event.target as Element).closest<HTMLElement>("[data-sketch]");
      if (edit) openSketch(edit.dataset.sketch!);
    });
    return el;
  }

  /** Swap the drawing alone: the Edit button may have the focus. */
  updateDOM(dom: HTMLElement): boolean {
    const now = dom.firstElementChild;
    const next = parse(this.html);
    const edit = now?.querySelector<HTMLElement>("[data-sketch]");
    const nextEdit = next.querySelector<HTMLElement>("[data-sketch]");
    if (now && edit && nextEdit) {
      now.firstElementChild!.replaceWith(next.firstElementChild!);
      edit.dataset.sketch = this.id;
    } else dom.replaceChildren(next);
    return true;
  }

  ignoreEvent(): boolean {
    return true;
  }
}

type Sketches = {
  /** Markup by ID, kept until somebody draws. */
  html: Map<string, string>;
  deco: DecorationSet;
};

const drawn = StateEffect.define<null>();

function build(state: EditorState, html: Map<string, string>): Sketches {
  const caret = state.selection.main.head;
  const found = [];
  let from = 0;
  let text: string | null = null;
  for (const line of state.doc.iterLines()) {
    const at = from;
    const to = at + line.length;
    from = to + 1;
    const id = line.startsWith("[") ? sketchIdOf(line) : null;
    if (!id || (caret >= at && caret <= to)) continue;
    // Inside an equation it is TeX, however it looks.
    text ??= state.doc.toString();
    if (findMathAtCursor(text, at)) continue;
    let block = html.get(id);
    if (block === undefined) {
      block = sketchBlockHtml(id, readSketch(id), canEditSketches());
      html.set(id, block);
    }
    // Not a block widget: those lose their line number, and Vim skips them.
    found.push(Decoration.replace({ widget: new SketchWidget(id, block) }).range(at, to));
  }
  return { html, deco: Decoration.set(found) };
}

const sketches = StateField.define<Sketches>({
  create: (state) => build(state, new Map()),
  update(value, tr) {
    if (tr.effects.some((effect) => effect.is(drawn))) return build(tr.state, new Map());
    if (tr.docChanged) return build(tr.state, value.html);
    if (!tr.selection) return value;
    // Moving the caret only matters when it enters or leaves a sketch's line.
    const lineOf = (state: EditorState) => state.doc.lineAt(state.selection.main.head);
    const before = lineOf(tr.startState);
    const after = lineOf(tr.state);
    if (before.from === after.from) return value;
    return sketchIdOf(before.text) || sketchIdOf(after.text)
      ? build(tr.state, value.html)
      : value;
  },
  provide: (field) => EditorView.decorations.from(field, (value) => value.deco),
});

/** Several strokes can arrive at once, and in the middle of an editor update. */
const redraw = ViewPlugin.fromClass(
  class {
    private timer = 0;
    private readonly stop: () => void;

    constructor(view: EditorView) {
      this.stop = subscribeSketches(() => {
        if (this.timer) return;
        this.timer = window.setTimeout(() => {
          this.timer = 0;
          view.dispatch({ effects: drawn.of(null) });
        }, 30);
      });
    }

    destroy() {
      window.clearTimeout(this.timer);
      this.stop();
    }
  },
);

/** Live view: sketches drawn in place of their `[sketch:ID]` lines. */
export const liveSketches: Extension = [sketches, redraw];
