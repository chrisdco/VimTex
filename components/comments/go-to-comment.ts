import { EditorView } from "@codemirror/view";
import { commentEditor } from "@/lib/comments/editor";
import type { Range } from "@/lib/comments/anchor";

/** Put the caret at the start of the commented text and bring it into view. */
export function goToRange(range: Range): void {
  const view = commentEditor();
  if (!view) return;
  const from = Math.min(range.from, view.state.doc.length);
  view.dispatch({
    selection: { anchor: from },
    effects: EditorView.scrollIntoView(from, { y: "center" }),
  });
  // On a phone focus would bring up the keyboard over what was just shown.
  if (!window.matchMedia("(pointer: coarse)").matches) view.focus();
}

/** Next and previous count from here. */
export const caretOffset = (): number =>
  commentEditor()?.state.selection.main.head ?? 0;
