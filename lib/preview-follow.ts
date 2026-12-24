import { coveredBy, findEditor, textOf } from "@/lib/live-panes";
import type { NotePart } from "@/lib/render-note";
import { partAt, scrollTopToShow } from "@/lib/preview-place";
import { subscribeCaret } from "@/lib/writing-spot";

/**
 * Keeps the part under the caret on screen in the preview. Scrolling the
 * preview by hand stops that until the caret moves to another line.
 */
export function followCaret(
  pane: HTMLElement,
  shown: () => { note: string; parts: readonly NotePart[] } | null,
): { follow: () => void; stop: () => void } {
  let frame = 0;
  let heldAtLine: number | null = null;

  const caretLine = () => {
    const view = findEditor();
    return view
      ? view.state.doc.lineAt(view.state.selection.main.head).number
      : 0;
  };

  const target = (): number | null => {
    const view = findEditor();
    const now = shown();
    // No focus check: after a Vim `/` search the caret moves before focus does.
    if (!view || !now || pane.clientHeight === 0) return null;
    // The preview draws a moment later than the text; it asks again then.
    if (textOf(view) !== now.note) return null;
    const head = view.state.selection.main.head;
    const index = partAt(now.parts, head);
    const part = now.parts[index];
    const el = pane.children[index];
    if (!part || !el) return null;
    const height = pane.clientHeight - coveredBy(pane);
    const origin = pane.getBoundingClientRect().top - pane.scrollTop;
    const box = el.getBoundingClientRect();
    let top = box.top - origin;
    let bottom = box.bottom - origin;
    if (box.height > height * 0.4 && part.to > part.from) {
      // A long paragraph: aim at the line in it, not the whole of it.
      const share = Math.min(1, (head - part.from) / (part.to - part.from));
      top += share * Math.max(0, box.height - 40);
      bottom = top + 40;
    }
    return scrollTopToShow(
      top,
      bottom,
      pane.scrollTop,
      height,
      pane.scrollHeight - pane.clientHeight,
    );
  };

  const follow = () => {
    if (heldAtLine !== null) {
      if (caretLine() === heldAtLine) return;
      heldAtLine = null;
    }
    if (frame) return;
    const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let left = 40;
    const tick = () => {
      frame = 0;
      const wanted = target();
      if (wanted === null) return;
      const gap = wanted - pane.scrollTop;
      left -= 1;
      if (Math.abs(gap) < 1 || left <= 0) return;
      const jump = calm || Math.abs(gap) > pane.clientHeight || Math.abs(gap) < 3;
      const move = jump ? gap : gap * 0.3;
      pane.scrollTop += Math.abs(move) < 1 ? Math.sign(gap) : move;
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
  };

  const hold = () => {
    cancelAnimationFrame(frame);
    frame = 0;
    heldAtLine = caretLine();
  };

  const quiet = { passive: true } as const;
  pane.addEventListener("wheel", hold, quiet);
  pane.addEventListener("touchmove", hold, quiet);
  pane.addEventListener("pointerdown", hold, quiet);
  const off = subscribeCaret(follow);
  return {
    follow,
    stop: () => {
      off();
      cancelAnimationFrame(frame);
      pane.removeEventListener("wheel", hold);
      pane.removeEventListener("touchmove", hold);
      pane.removeEventListener("pointerdown", hold);
    },
  };
}
