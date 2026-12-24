import { GRAPH_EVENT } from "./graph-views";
import { equationsOf, findEditor, findPreview, textOf } from "./live-panes";
import { findMathAtCursor } from "./render-note";
import { withSharedMacros } from "./shared-macros";
import { notify } from "./toasts";

const frame = () => new Promise(requestAnimationFrame);

/** An open palette would pull the focus back into itself. */
async function paletteClosed(): Promise<void> {
  const end = performance.now() + 1_000;
  do await frame();
  while (document.activeElement?.closest("[role=dialog]") && performance.now() < end);
  await frame();
}

/** The preview's block for an equation, once the preview shows this text. */
function blockOf(text: string, from: number): HTMLElement | null {
  const equations = equationsOf(text);
  const blocks = findPreview()?.querySelectorAll<HTMLElement>(".vt-tex-src");
  if (blocks?.length !== equations.length) return null;
  return blocks[equations.findIndex((eq) => eq.from === from)] ?? null;
}

/**
 * The keyboard's way to a graph: draw the caret's equation and put the focus
 * on it. Escape or Close goes back to the note.
 */
export async function graphAtCaret(openPreview: () => void): Promise<void> {
  const view = findEditor();
  if (!view) return;
  /** Why there is no graph, and the caret back where it was. */
  const say = async (why: string) => {
    notify.info(why);
    await paletteClosed();
    findEditor()?.focus();
  };
  const text = textOf(view);
  const math = findMathAtCursor(text, view.state.selection.main.head);
  if (math?.type !== "math") {
    return say("Put the cursor in an equation first.");
  }
  const { readGraph } = await import("./graph");
  if (!math.display || !readGraph(withSharedMacros(math.content))) {
    return say("Only a function on its own line, like \\[ y = x^2 \\], has a graph.");
  }
  if (!findPreview()) openPreview();
  await paletteClosed();
  for (const end = performance.now() + 4_000; performance.now() < end; await frame()) {
    // A preview that has just opened, or an edit it has yet to draw.
    const block = blockOf(text, math.from);
    if (!block) continue;
    block.dispatchEvent(new CustomEvent(GRAPH_EVENT, { bubbles: true }));
    return;
  }
  await say("Open the preview to see the graph.");
}
