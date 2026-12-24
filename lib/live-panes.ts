import type { Text } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import {
  interpolate,
  readingHeight,
  scrollTopFor,
  type Landmark,
  type Place,
} from "@/lib/live-follow";
import { parseDraft } from "@/lib/render-note";

/**
 * Reads and moves the editor and preview for follow and point. It only ever
 * scrolls: no edits, no selection changes, no focus changes.
 */

const HEADING =
  /^(?:#{1,6}\s+.+|\\(?:part|chapter|section|subsection|subsubsection)\*?\{.+\}\s*)$/gm;

export function findEditor(): EditorView | null {
  const el = document.querySelector<HTMLElement>("main .cm-editor");
  return el ? EditorView.findFromDOM(el) : null;
}

/** The preview pane, or null when it is not on screen (Live view, phones). */
export function findPreview(): HTMLElement | null {
  const el = document.querySelector<HTMLElement>(
    ".latex-preview:not(.vt-print-root)",
  );
  return el && el.clientHeight > 0 ? el : null;
}

/** The note's text, built once per version however many frames ask for it. */
let lastDoc: Text | null = null;
let lastText = "";
export function textOf(view: EditorView): string {
  if (view.state.doc !== lastDoc) {
    lastDoc = view.state.doc;
    lastText = lastDoc.toString();
  }
  return lastText;
}

let cached: { text: string; starts: { from: number; to: number }[] } | null =
  null;

/** Every equation in the note, in order, as source ranges. */
export function equationsOf(text: string): { from: number; to: number }[] {
  if (cached?.text !== text) {
    const starts = parseDraft(text)
      .filter((seg) => seg.type === "math")
      .map(({ from, to }) => ({ from, to }));
    cached = { text, starts };
  }
  return cached.starts;
}

export function equationAtOffset(text: string, offset: number): number {
  return equationsOf(text).findIndex(
    ({ from, to }) => offset >= from && offset < to,
  );
}

/* ---- Place in the note <-> height in a pane ---- */

function editorHeightOf(view: EditorView, offset: number): number {
  const pos = Math.min(offset, view.state.doc.length);
  const block = view.lineBlockAt(pos);
  const part = block.length > 0 ? (pos - block.from) / block.length : 0;
  return view.documentPadding.top + block.top + part * block.height;
}

function editorOffsetAt(view: EditorView, y: number): number {
  const height = y - view.documentPadding.top;
  const block = view.lineBlockAtHeight(height);
  const part = block.height > 0 ? (height - block.top) / block.height : 0;
  return Math.round(
    block.from + Math.max(0, Math.min(part, 1)) * block.length,
  );
}

function previewLandmarks(preview: HTMLElement, text: string): Landmark[] {
  const top = preview.getBoundingClientRect().top - preview.scrollTop;
  const y = (el: Element) => el.getBoundingClientRect().top - top;
  const marks: Landmark[] = [];

  const equations = equationsOf(text);
  const rendered = preview.querySelectorAll(".vt-tex-src");
  // The preview redraws a moment after the text; skip marks until it matches.
  if (rendered.length === equations.length) {
    equations.forEach(({ from }, i) =>
      marks.push({ offset: from, y: y(rendered[i]!) }),
    );
  }
  const titles = preview.querySelectorAll("h1, h2, h3, h4");
  const headings = titles.length > 0 ? [...text.matchAll(HEADING)] : [];
  if (titles.length === headings.length) {
    headings.forEach((match, i) =>
      marks.push({ offset: match.index, y: y(titles[i]!) }),
    );
  }
  marks.sort((a, b) => a.offset - b.offset);
  return [
    { offset: 0, y: 0 },
    ...marks,
    { offset: text.length, y: preview.scrollHeight },
  ];
}

/** The place someone reads in a pane they have just scrolled. */
export function readingOffset(pane: "editor" | "preview"): number | null {
  const view = findEditor();
  if (!view) return null;
  if (pane === "editor") {
    const el = view.scrollDOM;
    return editorOffsetAt(
      view,
      readingHeight(el.scrollTop, el.clientHeight, el.scrollHeight),
    );
  }
  const el = findPreview();
  if (!el) return null;
  return Math.round(
    interpolate(
      previewLandmarks(el, textOf(view)),
      "y",
      readingHeight(el.scrollTop, el.clientHeight, el.scrollHeight),
    ),
  );
}

/** Studio pads the end of both panes by as much as its dock covers. */
export function coveredBy(pane: HTMLElement): number {
  const padded = pane.querySelector(".cm-content") ?? pane;
  const pad = parseFloat(getComputedStyle(padded).paddingBottom) || 0;
  return Math.min(pad, pane.clientHeight / 2);
}

/** Move one pane a step towards the target. Returns true when it is there. */
function step(
  el: HTMLElement,
  y: number,
  kind: Place["kind"],
  jump: boolean,
): boolean {
  const wanted = scrollTopFor(
    y,
    kind,
    el.scrollTop,
    el.clientHeight,
    el.scrollHeight,
    coveredBy(el),
  );
  const gap = wanted - el.scrollTop;
  if (Math.abs(gap) < 1) return true;
  const move = jump || Math.abs(gap) < 4 ? gap : gap * 0.28;
  el.scrollTop += Math.abs(move) < 1 ? Math.sign(gap) : move;
  return false;
}

/** Line heights are measured as they scroll in, so aim again every frame. */
export function glideTo(getTarget: () => {
  offset: number;
  kind: Place["kind"];
} | null): () => void {
  const jump = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  let frame = 0;
  let left = 90;
  let settled = 0;
  const tick = () => {
    const target = getTarget();
    const view = findEditor();
    left -= 1;
    if (!target || !view || left <= 0) return;
    const editorDone = step(
      view.scrollDOM,
      editorHeightOf(view, target.offset),
      target.kind,
      jump,
    );
    const preview = findPreview();
    const previewDone =
      !preview ||
      step(
        preview,
        interpolate(
          previewLandmarks(preview, textOf(view)),
          "offset",
          target.offset,
        ),
        target.kind,
        jump,
      );
    settled = editorDone && previewDone ? settled + 1 : 0;
    if (settled < 3) frame = requestAnimationFrame(tick);
  };
  frame = requestAnimationFrame(tick);
  return () => cancelAnimationFrame(frame);
}

/* ---- Equations on screen ---- */

export type EquationBox = {
  rect: { top: number; left: number; width: number; height: number };
  /** False when it is scrolled out of its pane. */
  visible: boolean;
};

/** Where an equation is drawn: the preview if there is one, else the editor. */
export function equationBox(index: number): EquationBox | null {
  const view = findEditor();
  if (!view) return null;
  const equations = equationsOf(textOf(view));
  const range = equations[index];
  if (!range) return null;

  let pane: HTMLElement;
  let box: { top: number; bottom: number; left: number; right: number };
  const preview = findPreview();
  const rendered = preview?.querySelectorAll(".vt-tex-src");
  if (preview && rendered?.length === equations.length) {
    pane = preview;
    const el = rendered[index]!;
    // A display equation's wrapper is as wide as the pane; ring the maths.
    const maths = el.querySelector(".katex-display > .katex > .katex-html");
    if (maths && maths.children.length > 0) {
      const rects = [...maths.children].map((c) => c.getBoundingClientRect());
      box = {
        top: Math.min(...rects.map((r) => r.top)),
        bottom: Math.max(...rects.map((r) => r.bottom)),
        left: Math.min(...rects.map((r) => r.left)),
        right: Math.max(...rects.map((r) => r.right)),
      };
    } else {
      box = el.getBoundingClientRect();
    }
  } else {
    pane = view.scrollDOM;
    const start = view.coordsAtPos(range.from, 1);
    const end = view.coordsAtPos(range.to, -1);
    if (start && end) {
      const oneLine = Math.abs(start.top - end.top) < 4;
      const content = view.contentDOM.getBoundingClientRect();
      box = {
        top: Math.min(start.top, end.top),
        bottom: Math.max(start.bottom, end.bottom),
        left: oneLine ? Math.min(start.left, end.left) : content.left,
        right: oneLine ? Math.max(start.right, end.right) : content.right,
      };
    } else {
      const top = view.documentTop + view.lineBlockAt(range.from).top;
      const { left, right } = pane.getBoundingClientRect();
      box = { top, bottom: top + 20, left, right };
    }
  }

  const clip = pane.getBoundingClientRect();
  const left = Math.max(box.left - 8, clip.left + 2);
  const right = Math.min(box.right + 8, clip.right - 2);
  return {
    rect: {
      top: box.top - 6,
      left,
      width: Math.max(0, right - left),
      height: box.bottom - box.top + 12,
    },
    visible:
      box.bottom > clip.top + 8 && box.top < clip.bottom - coveredBy(pane) - 8 && right > left,
  };
}

/** The equation under a click, or -1. */
export function equationFromEvent(event: MouseEvent): number {
  const target = event.target instanceof Element ? event.target : null;
  const view = findEditor();
  if (!target || !view) return -1;
  const preview = findPreview();
  const wrap = target.closest(".vt-tex-src");
  if (preview && wrap && preview.contains(wrap)) {
    return [...preview.querySelectorAll(".vt-tex-src")].indexOf(wrap);
  }
  if (view.contentDOM.contains(target)) {
    const pos = view.posAtCoords({ x: event.clientX, y: event.clientY });
    if (pos !== null) {
      return equationAtOffset(textOf(view), pos);
    }
  }
  return -1;
}

/** Where keyboard pointing starts: the caret's equation, else one in view. */
export function firstEquation(): number {
  const view = findEditor();
  if (!view) return -1;
  const text = textOf(view);
  const atCaret = equationAtOffset(text, view.state.selection.main.head);
  if (atCaret >= 0 && equationBox(atCaret)?.visible) return atCaret;
  const count = equationsOf(text).length;
  for (let i = 0; i < count; i += 1) if (equationBox(i)?.visible) return i;
  return count > 0 ? 0 : -1;
}
