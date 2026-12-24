/**
 * Hover / click bar on preview equations: copy as TeX, SVG or PNG, or draw a
 * graph. On a touch screen a tap brings it up for the graph alone.
 * Pill sits just above the glyphs with a small gap; an invisible hit-bridge
 * below keeps hover stable without covering the math.
 */

import { copyEquationPng, copyEquationSvg } from "./equation-image.ts";
import type { GraphViews } from "./graph-views.ts";
import { withSharedMacros } from "./shared-macros.ts";
import { notify } from "./toasts.tsx";

async function copyText(text: string): Promise<boolean> {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      /* fall through */
    }
  }
  try {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand("copy");
    ta.remove();
    return ok;
  } catch {
    return false;
  }
}

function reportImageResult(
  result: "copied" | "downloaded" | "failed",
  kind: "PNG" | "SVG",
): void {
  if (result === "copied") notify.success(`Copied equation ${kind}`);
  else if (result === "downloaded") notify.success(`Downloaded equation ${kind}`);
  else notify.error(`Could not copy equation ${kind}`);
}

/** Attach preview equation copy UI. Returns a disposer. */
export function attachEquationCopyBar(
  container: HTMLElement,
  graphs?: GraphViews,
): () => void {
  const hovers = window.matchMedia?.("(hover: hover)").matches ?? false;
  if (!hovers && !graphs) return () => {};

  let bar: HTMLDivElement | null = null;
  let texBtn: HTMLButtonElement | null = null;
  let graphBtn: HTMLButtonElement | null = null;
  let current: HTMLElement | null = null;
  let feedbackTimer: number | undefined;
  let hideTimer: number | undefined;
  let busy = false;

  const makeFmtButton = (label: string, aria: string) => {
    const el = document.createElement("button");
    el.type = "button";
    el.className = "vt-copy-equation-fmt";
    el.textContent = label;
    el.setAttribute("aria-label", aria);
    return el;
  };

  const ensureBar = () => {
    if (bar) return bar;
    const wrap = document.createElement("div");
    wrap.className = "vt-copy-equation-bar";
    wrap.setAttribute("role", "toolbar");
    wrap.setAttribute("aria-label", "Equation");

    const tex = document.createElement("button");
    tex.type = "button";
    tex.className = "vt-copy-equation";
    tex.textContent = "TeX";
    tex.setAttribute("aria-label", "Copy equation as TeX");
    tex.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      const source = current?.getAttribute("data-tex") ?? "";
      if (!source) return;
      void copyText(source);
      flashCopied();
    });

    const svg = makeFmtButton("SVG", "Copy equation as SVG");
    svg.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      void copyImage("svg");
    });

    const png = makeFmtButton("PNG", "Copy equation as PNG");
    png.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      void copyImage("png");
    });

    const graph = makeFmtButton("Graph", "Graph this equation");
    graph.hidden = true;
    graph.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      if (!current || !graphs) return;
      void graphs.toggle(current);
      hideBar();
    });
    graphBtn = graph;

    if (hovers) wrap.append(tex, svg, png);
    else wrap.classList.add("vt-copy-equation-touch");
    wrap.append(graph);
    wrap.addEventListener("pointerenter", cancelHide);
    wrap.addEventListener("pointerdown", cancelHide);
    wrap.addEventListener("pointerleave", (event) => {
      if (busy) return;
      if (wrapperFrom(event.relatedTarget) === current) return;
      scheduleHide();
    });
    document.body.appendChild(wrap);
    bar = wrap;
    texBtn = tex;
    return wrap;
  };

  const flashCopied = () => {
    if (!texBtn) return;
    texBtn.textContent = "Copied";
    window.clearTimeout(feedbackTimer);
    feedbackTimer = window.setTimeout(() => {
      if (texBtn) texBtn.textContent = "TeX";
    }, 1200);
  };

  const copyImage = async (kind: "png" | "svg") => {
    cancelHide();
    const target = current;
    if (!target) {
      notify.error("Hover the equation, then click PNG or SVG");
      return;
    }
    if (busy) return;
    if (target.querySelector(".math-error")) {
      notify.error("That equation has a render error");
      return;
    }
    busy = true;
    try {
      const result =
        kind === "png"
          ? await copyEquationPng(target)
          : await copyEquationSvg(target);
      reportImageResult(result, kind === "png" ? "PNG" : "SVG");
    } finally {
      busy = false;
    }
  };

  const cancelHide = () => {
    window.clearTimeout(hideTimer);
    hideTimer = undefined;
  };

  const hideBar = () => {
    if (busy) return;
    cancelHide();
    current = null;
    if (bar) bar.style.display = "none";
  };

  const scheduleHide = () => {
    cancelHide();
    hideTimer = window.setTimeout(hideBar, 280);
  };

  const positionBar = (el: HTMLElement) => {
    const glyph = el.querySelector<HTMLElement>(".katex") ?? el;
    const rect = glyph.getBoundingClientRect();
    const toolbar = ensureBar();
    toolbar.style.display = "flex";
    const barRect = toolbar.getBoundingClientRect();
    const barWidth = barRect.width || 118;
    const barHeight = barRect.height || 22;
    const gap = 6;
    const top = Math.max(4, rect.top - barHeight - gap);
    const left = Math.min(
      window.innerWidth - barWidth - 8,
      Math.max(8, rect.right - barWidth + 8),
    );
    toolbar.style.top = `${top}px`;
    toolbar.style.left = `${left}px`;
  };

  /** The reader of functions loads with the first equation pointed at. */
  const canGraph = async (wrapper: HTMLElement): Promise<boolean> => {
    if (!graphs || !wrapper.classList.contains("katex-display-wrap")) return false;
    if (graphs.isOpen(wrapper)) return true;
    try {
      const { readGraph } = await import("./graph.ts");
      return readGraph(withSharedMacros(wrapper.getAttribute("data-tex") ?? "")) !== null;
    } catch {
      return false;
    }
  };

  const showOn = (wrapper: HTMLElement) => {
    cancelHide();
    if (current === wrapper) {
      positionBar(wrapper);
      return;
    }
    current = wrapper;
    ensureBar();
    graphBtn!.hidden = true;
    if (hovers) positionBar(wrapper);
    else bar!.style.display = "none";
    void canGraph(wrapper).then((can) => {
      if (!can || current !== wrapper || !graphBtn) return;
      graphBtn.hidden = false;
      graphBtn.setAttribute("aria-pressed", String(graphs!.isOpen(wrapper)));
      positionBar(wrapper);
    });
  };

  const wrapperFrom = (node: EventTarget | null): HTMLElement | null => {
    if (!(node instanceof Element)) return null;
    if (node.closest(".vt-copy-equation-bar")) return current;
    if (node.closest(".vt-graph")) return null;
    const wrapper = node.closest<HTMLElement>(".vt-tex-src");
    if (!wrapper || !container.contains(wrapper)) return null;
    return wrapper;
  };

  const onPointerOver = (event: PointerEvent) => {
    const wrapper = wrapperFrom(event.target);
    if (wrapper) showOn(wrapper);
  };

  const onPointerOut = (event: PointerEvent) => {
    if (wrapperFrom(event.relatedTarget) === current) return;
    if (event.relatedTarget instanceof Element) {
      if (event.relatedTarget.closest(".vt-copy-equation-bar")) {
        cancelHide();
        return;
      }
    }
    if (wrapperFrom(event.target) === current) scheduleHide();
  };

  const onScroll = () => {
    if (!hovers) hideBar();
    else if (current) positionBar(current);
  };

  const onClick = (event: MouseEvent) => {
    if ((event.target as HTMLElement).closest?.(".vt-copy-equation-bar")) return;
    const wrapper = wrapperFrom(event.target);
    if (!hovers) {
      if (wrapper && wrapper !== current) showOn(wrapper);
      else hideBar();
      return;
    }
    if (!wrapper) return;
    const tex = wrapper.getAttribute("data-tex") ?? "";
    if (!tex) return;
    void copyText(tex);
    showOn(wrapper);
    flashCopied();
  };

  if (hovers) {
    container.addEventListener("pointerover", onPointerOver);
    container.addEventListener("pointerout", onPointerOut);
  }
  container.addEventListener("scroll", onScroll, true);
  container.addEventListener("click", onClick);

  return () => {
    container.removeEventListener("pointerover", onPointerOver);
    container.removeEventListener("pointerout", onPointerOut);
    container.removeEventListener("scroll", onScroll, true);
    container.removeEventListener("click", onClick);
    window.clearTimeout(feedbackTimer);
    cancelHide();
    bar?.remove();
    bar = null;
    texBtn = null;
    graphBtn = null;
    current = null;
  };
}
