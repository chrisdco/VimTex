import type { Extension } from "@codemirror/state";
import { type EditorView, ViewPlugin } from "@codemirror/view";
import { MAX_SKETCHES, newSketchId, sketchIdsIn } from "./sketch";
import {
  SKETCH_MIME,
  planSketchPaste,
  readSketchClip,
  sketchClipFor,
} from "./sketch-clipboard";
import { readSketch, sketchStore } from "./sketch-store";
import { notify } from "./toasts";

const nothingSelected = (view: EditorView) =>
  view.state.selection.ranges.every((range) => range.empty);

/** Copy and cut also take the strokes. The plain text stays the editor's own. */
export const copySketches: Extension = ViewPlugin.fromClass(
  class {
    private line = false;

    constructor(private readonly view: EditorView) {
      for (const type of ["copy", "cut"] as const) {
        view.dom.addEventListener(type, this.before, true);
        view.dom.addEventListener(type, this.after);
      }
    }

    private readonly before = () => {
      this.line = nothingSelected(this.view);
    };

    /** The editor has put its text on the clipboard by now. */
    private readonly after = (event: ClipboardEvent) => {
      const data = event.clipboardData;
      if (!data || !event.defaultPrevented) return;
      const clip = sketchClipFor(data.getData("text/plain"), readSketch, this.line);
      if (clip) data.setData(SKETCH_MIME, clip);
    };

    destroy() {
      for (const type of ["copy", "cut"] as const) {
        this.view.dom.removeEventListener(type, this.before, true);
        this.view.dom.removeEventListener(type, this.after);
      }
    }
  },
);

/**
 * Save the strokes that came with a paste. Returns the text to put in the
 * note, and whether it is a whole line that goes above the caret's.
 */
export function takeSketches(
  view: EditorView,
  data: DataTransfer | null,
  text: string,
): { text: string; line: boolean } {
  const store = sketchStore();
  if (!store || store.readOnly || !sketchIdsIn(text).length) return { text, line: false };
  const clip = readSketchClip(data?.getData(SKETCH_MIME) ?? "");
  const { state } = view;
  const note = state.update(state.replaceSelection("")).newDoc.toString();
  const plan = planSketchPaste(text, note, clip.strokes, readSketch, newSketchId);
  store.addAll(plan.add, plan.text);
  if (plan.dropped) {
    notify.info(
      `A note can hold ${MAX_SKETCHES} sketches. ${plan.dropped} came without ${plan.dropped === 1 ? "its" : "their"} drawing.`,
    );
  }
  return { text: plan.text, line: clip.line && nothingSelected(view) };
}
