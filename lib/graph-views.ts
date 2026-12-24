import type { GraphPanel } from "./graph-panel.ts";

/**
 * Which equations of the preview have a graph open. The preview replaces the
 * blocks that changed; a graph moves along to the block that took its place.
 * The drawing itself is loaded on first use.
 */

const WRAP = "katex-display-wrap";
/** Sent to an equation's block: open its graph and put the focus on it. */
export const GRAPH_EVENT = "vimtex:graph";

export type GraphViews = {
  isOpen: (wrap: HTMLElement) => boolean;
  toggle: (wrap: HTMLElement) => Promise<void>;
  /** Tell it that these blocks were replaced by those. */
  replaced: (removed: readonly Element[], added: readonly Element[]) => void;
  /** Open again what was open when the preview was last on screen. */
  restore: () => void;
  stop: () => void;
};

const texOf = (el: Element) => el.getAttribute("data-tex") ?? "";

/** Same equation a few keystrokes apart, not another one in its place. */
export function sameEquation(a: string, b: string): boolean {
  const shorter = Math.min(a.length, b.length);
  let start = 0;
  while (start < shorter && a[start] === b[start]) start += 1;
  let end = 0;
  while (end < shorter - start && a.at(-1 - end) === b.at(-1 - end)) end += 1;
  return shorter > 0 && (start + end) * 2 >= shorter;
}

/** For each open graph (by place in `before`), its place in `after`, or -1. */
export function matchEquations(
  before: readonly string[],
  after: readonly string[],
  open: readonly number[],
): number[] {
  if (before.length === after.length) return [...open];
  const used = new Set<number>();
  return open.map((i) => {
    const free = after.map((_, j) => j).filter((j) => !used.has(j));
    const at =
      free.find((j) => after[j] === before[i]) ??
      free.find((j) => sameEquation(before[i]!, after[j]!)) ??
      -1;
    if (at >= 0) used.add(at);
    return at;
  });
}

/** The phone shows the note or the preview: switching must not close graphs. */
let left: { room: string; at: number; tex: string }[] = [];
const roomNow = () => window.location.pathname + window.location.search;

export function graphViews(container: HTMLElement): GraphViews {
  const open = new Map<Element, GraphPanel>();
  let stopped = false;

  const close = (wrap: Element) => {
    open.get(wrap)?.destroy();
    open.delete(wrap);
  };
  const wrapOf = (panel: GraphPanel) =>
    [...open].find(([, p]) => p === panel)?.[0];
  const wraps = () => [...container.querySelectorAll<HTMLElement>(`:scope > .${WRAP}`)];

  const show = async (wrap: HTMLElement, reveal: boolean) => {
    const { createGraphPanel } = await import("./graph-panel.ts");
    if (stopped || open.has(wrap) || !wrap.isConnected) return;
    const panel = createGraphPanel(() => {
      // Closed from the keyboard, the focus goes back to the note.
      const keys = panel.el.querySelector(":focus-visible") !== null;
      const at = wrapOf(panel);
      if (at) close(at);
      if (keys) document.querySelector<HTMLElement>("main .cm-content")?.focus();
    });
    open.set(wrap, panel);
    wrap.append(panel.el);
    panel.update(texOf(wrap));
    if (reveal) panel.el.scrollIntoView({ block: "nearest" });
  };

  const onGraph = (event: Event) => {
    const wrap = event.target as HTMLElement;
    void show(wrap, true).then(() =>
      wrap.querySelector<HTMLElement>(".vt-graph-plot")?.focus(),
    );
  };
  container.addEventListener(GRAPH_EVENT, onGraph);

  return {
    isOpen: (wrap) => open.has(wrap),
    toggle: async (wrap) => {
      if (open.has(wrap)) close(wrap);
      else await show(wrap, true);
    },
    replaced: (removed, added) => {
      if (!open.size) return;
      const old = removed.filter((el) => el.classList.contains(WRAP));
      const next = added.filter((el) => el.classList.contains(WRAP));
      const moving = old.flatMap((el, i) => (open.has(el) ? [i] : []));
      if (!moving.length) return;
      const places = matchEquations(old.map(texOf), next.map(texOf), moving);
      moving.forEach((from, n) => {
        const wrap = old[from]!;
        const to = next[places[n]!];
        const panel = open.get(wrap)!;
        if (!to) return close(wrap);
        open.delete(wrap);
        open.set(to, panel);
        panel.moveTo(to);
        panel.update(texOf(to));
      });
    },
    restore: () => {
      const all = wraps();
      const room = roomNow();
      for (const { at, tex, room: was } of left) {
        const wrap = all[at];
        if (was === room && wrap && sameEquation(tex, texOf(wrap))) void show(wrap, false);
      }
      left = [];
    },
    stop: () => {
      stopped = true;
      container.removeEventListener(GRAPH_EVENT, onGraph);
      const all = wraps();
      const room = roomNow();
      const now = [...open.keys()].map((wrap) => ({
        room,
        at: all.indexOf(wrap as HTMLElement),
        tex: texOf(wrap),
      }));
      if (now.length) left = now;
      [...open.keys()].forEach(close);
    },
  };
}
