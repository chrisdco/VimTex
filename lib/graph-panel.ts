import "../components/graph.css";
import {
  chooseView, curve, describeGraph, readGraph, sampleCurve, show, ticks, zoom,
  type Feature, type Graph, type Params, type View,
} from "./graph.ts";
import { withSharedMacros } from "./shared-macros.ts";

/** One open graph under an equation, drawn as SVG. */
export type GraphPanel = {
  el: HTMLElement;
  update: (tex: string) => void;
  moveTo: (wrap: Element) => void;
  destroy: () => void;
};

const SVG = "http://www.w3.org/2000/svg";
const REDRAW_MS = 90;
let ids = 0;

function svg(name: string, attrs: Record<string, string | number>, text?: string) {
  const el = document.createElementNS(SVG, name);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
  if (text !== undefined) el.textContent = text;
  return el;
}

function button(label: string, name: string, run: () => void) {
  const el = document.createElement("button");
  el.type = "button";
  el.textContent = label;
  if (name !== label) el.setAttribute("aria-label", name);
  el.addEventListener("click", run);
  return el;
}

const pretty = (name: string) =>
  ({ alpha: "α", beta: "β", theta: "θ", phi: "φ", varphi: "φ", lambda: "λ", mu: "μ", omega: "ω",
    rho: "ρ", tau: "τ", psi: "ψ", sigma: "σ", gamma: "γ", eta: "η", kappa: "κ" })[name] ??
  name.replace(/_/g, "");

export function createGraphPanel(onClose: () => void): GraphPanel {
  let graph: Graph | null = null;
  let f: (x: number) => number = () => NaN;
  let view: View = { x0: -5, x1: 5, y0: -5, y1: 5 };
  let marks: Feature[] = [];
  let params: Params = {};
  /** Zoomed by hand: an edit then leaves the window alone. */
  let held = false;
  let at: number | null = null;
  let drawnTex: string | null = null;
  let timer = 0;
  let frame = 0;
  let width = 0;
  const clip = `vt-graph-clip-${(ids += 1)}`;

  const el = document.createElement("div");
  el.className = "vt-graph";
  el.setAttribute("role", "group");

  const head = document.createElement("div");
  head.className = "vt-graph-head";
  const read = document.createElement("span");
  read.className = "vt-graph-read";
  const reset = button("Reset", "Reset the graph", () => {
    held = false;
    params = {};
    setCurve();
    fit();
    drawSliders();
    draw();
  });
  head.append(
    read,
    button("−", "Zoom out", () => zoomBy(1.6)),
    button("+", "Zoom in", () => zoomBy(1 / 1.6)),
    reset,
    button("Close", "Close the graph", onClose),
  );

  const plot = document.createElement("div");
  plot.className = "vt-graph-plot";
  plot.tabIndex = 0;
  plot.setAttribute("role", "slider");
  const note = document.createElement("p");
  note.className = "vt-graph-note";
  const sliders = document.createElement("div");
  sliders.className = "vt-graph-sliders";
  el.append(head, plot, sliders, note);

  const height = () => (width < 420 ? 210 : 260);
  const px = (x: number) => ((x - view.x0) / (view.x1 - view.x0)) * width;
  const py = (y: number) => {
    const h = height();
    const v = h - ((y - view.y0) / (view.y1 - view.y0)) * h;
    return Math.max(-h * 20, Math.min(h * 21, v));
  };
  const xOf = (left: number) => view.x0 + (left / width) * (view.x1 - view.x0);

  function setCurve() {
    if (graph) f = curve(graph, params);
  }
  function fit() {
    ({ view, marks } = chooseView(f));
  }

  function drawSliders() {
    const names = graph?.params ?? [];
    // Same letters: keep the elements, one may be under a finger.
    const now = [...sliders.querySelectorAll("input")];
    if (now.map((i) => i.name).join() === names.join()) {
      for (const input of now) {
        input.value = String(params[input.name] ?? 1);
        input.dispatchEvent(new Event("vt-shown"));
      }
      return;
    }
    sliders.replaceChildren(
      ...names.map((name) => {
        const label = document.createElement("label");
        const input = document.createElement("input");
        const value = document.createElement("output");
        Object.assign(input, { type: "range", name, min: "-5", max: "5", step: "0.1" });
        input.value = String(params[name] ?? 1);
        const say = () => (value.textContent = `${pretty(name)} = ${show(Number(input.value))}`);
        input.setAttribute("aria-label", pretty(name));
        input.addEventListener("vt-shown", say);
        input.addEventListener("input", () => {
          params = { ...params, [name]: Number(input.value) };
          say();
          setCurve();
          // The window stays put while a slider moves, so the curve visibly does.
          marks = chooseView(f).marks;
          drawSoon();
        });
        say();
        label.append(value, input);
        return label;
      }),
    );
  }

  function axes(root: Element) {
    const h = height();
    const [ox, oy] = [Math.max(0, Math.min(width, px(0))), Math.max(0, Math.min(h, py(0)))];
    const g = svg("g", { class: "vt-graph-axes", "aria-hidden": "true" });
    const xs = ticks(view.x0, view.x1, Math.max(3, width / 75));
    const ys = ticks(view.y0, view.y1, h / 50);
    for (const x of xs) if (x !== 0) g.append(svg("path", { class: "grid", d: `M${px(x)} 0V${h}` }));
    for (const y of ys) if (y !== 0) g.append(svg("path", { class: "grid", d: `M0 ${py(y)}H${width}` }));
    if (view.x0 <= 0 && view.x1 >= 0) g.append(svg("path", { class: "axis", d: `M${ox} 0V${h}` }));
    if (view.y0 <= 0 && view.y1 >= 0) g.append(svg("path", { class: "axis", d: `M0 ${oy}H${width}` }));
    const low = oy > h - 20;
    for (const x of xs) {
      if (x === 0 || px(x) < 14 || px(x) > width - 14) continue;
      g.append(svg("text", { x: px(x), y: low ? h - 6 : oy + 14, "text-anchor": "middle" }, show(x)));
    }
    const right = ox < 34;
    for (const y of ys) {
      if (y === 0 || py(y) < 10 || py(y) > h - 10) continue;
      if (low && py(y) > h - 22) continue;
      g.append(svg("text", {
        x: right ? ox + 6 : ox - 6, y: py(y) + 3.5, "text-anchor": right ? "start" : "end",
      }, show(y)));
    }
    root.append(g);
  }

  function draw() {
    cancelAnimationFrame(frame);
    frame = 0;
    if (!graph) return;
    width = plot.clientWidth;
    if (!width) return;
    const h = height();
    const root = svg("svg", { width, height: h, viewBox: `0 0 ${width} ${h}`, "aria-hidden": "true" });
    const defs = svg("clipPath", { id: clip });
    defs.append(svg("rect", { width, height: h }));
    root.append(defs);
    axes(root);
    const d = sampleCurve(f, view, width * 1.5)
      .map((line) => `M${line.map(([x, y]) => `${px(x).toFixed(2)} ${py(y).toFixed(2)}`).join("L")}`)
      .join("");
    root.append(svg("path", { class: "curve", d, "clip-path": `url(#${clip})` }));
    for (const p of marks) {
      if (p.kind === "hole" && p.x > view.x0 && p.x < view.x1) {
        root.append(svg("circle", { class: "hole", cx: px(p.x), cy: py(p.y), r: 3.5 }));
      }
    }
    root.append(svg("g", { class: "vt-graph-point" }));
    plot.replaceChildren(root);
    const words = describeGraph(graph, view, marks);
    el.setAttribute("aria-label", `Graph of ${graph.y}`);
    plot.setAttribute("aria-label", words);
    plot.setAttribute("aria-valuemin", String(view.x0));
    plot.setAttribute("aria-valuemax", String(view.x1));
    point();
  }
  const drawSoon = () => {
    if (!frame) frame = requestAnimationFrame(draw);
  };

  function point() {
    const g = plot.querySelector(".vt-graph-point");
    if (!g || !graph) return;
    g.replaceChildren();
    if (at !== null && (at < view.x0 || at > view.x1)) at = null;
    const x = at ?? Math.min(Math.max(0, view.x0), view.x1);
    const y = f(x);
    const words = `${pretty(graph.x)} = ${show(x)}, ${pretty(graph.y)} = ${show(y)}`;
    plot.setAttribute("aria-valuenow", String(x));
    plot.setAttribute("aria-valuetext", words);
    read.textContent = at === null ? "" : words;
    if (at === null || !Number.isFinite(y)) return;
    g.append(svg("path", { d: `M${px(x)} 0V${height()}` }));
    if (y >= view.y0 && y <= view.y1) g.append(svg("circle", { cx: px(x), cy: py(y), r: 4 }));
  }

  function zoomBy(by: number, cx?: number, cy?: number) {
    view = zoom(view, by, cx, cy);
    held = true;
    drawSoon();
  }

  /** Read at the pointer, or at the root or turning point right beside it. */
  function readAt(clientX: number) {
    const x = xOf(clientX - plot.getBoundingClientRect().left);
    const near = marks
      .filter((p) => p.kind === "root" || p.kind === "turn")
      .find((p) => Math.abs(px(p.x) - px(x)) < 6);
    // Steps a person would write down, not every digit of a pixel.
    const unit = 10 ** Math.floor(Math.log10((view.x1 - view.x0) / width));
    at = near ? near.x : Number((Math.round(x / unit) * unit).toPrecision(8));
    point();
  }

  const fingers = new Map<number, PointerEvent>();
  const apart = () => {
    const [a, b] = [...fingers.values()];
    return Math.hypot(a!.clientX - b!.clientX, a!.clientY - b!.clientY) || 1;
  };
  plot.addEventListener("pointerdown", (event) => {
    fingers.set(event.pointerId, event);
    readAt(event.clientX);
  });
  plot.addEventListener("pointermove", (event) => {
    if (fingers.has(event.pointerId) && fingers.size === 2) {
      const before = apart();
      fingers.set(event.pointerId, event);
      const [a, b] = [...fingers.values()];
      const box = plot.getBoundingClientRect();
      const y = view.y1 - (((a!.clientY + b!.clientY) / 2 - box.top) / height()) * (view.y1 - view.y0);
      zoomBy(before / apart(), xOf((a!.clientX + b!.clientX) / 2 - box.left), y);
    } else if (fingers.size < 2) readAt(event.clientX);
  });
  const lift = (event: PointerEvent) => {
    fingers.delete(event.pointerId);
    if (event.pointerType !== "mouse" || event.type !== "pointerleave") return;
    at = null;
    point();
  };
  for (const type of ["pointerup", "pointercancel", "pointerleave"] as const) {
    plot.addEventListener(type, lift);
  }
  // A trackpad pinch arrives as a wheel with Ctrl; a plain wheel scrolls on.
  plot.addEventListener("wheel", (event) => {
    if (!event.ctrlKey) return;
    event.preventDefault();
    const x = xOf(event.clientX - plot.getBoundingClientRect().left);
    zoomBy(Math.exp(Math.max(-0.5, Math.min(0.5, event.deltaY * 0.01))), x);
  }, { passive: false });
  plot.addEventListener("keydown", (event) => {
    const side = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (side) {
      const step = ticks(view.x0, view.x1, 60);
      const by = (step[1] ?? 1) - (step[0] ?? 0);
      const from = at ?? Math.min(Math.max(0, view.x0), view.x1);
      const next = Math.round(from / by + side * (event.shiftKey ? 10 : 1)) * by;
      at = Number(Math.min(view.x1, Math.max(view.x0, next)).toPrecision(10));
      point();
    } else if (event.key === "+" || event.key === "=") zoomBy(1 / 1.6);
    else if (event.key === "-") zoomBy(1.6);
    else if (event.key === "0") reset.click();
    else return;
    event.preventDefault();
    event.stopPropagation();
  });
  el.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;
    event.preventDefault();
    event.stopPropagation();
    onClose();
  });
  // The equation around it copies its TeX on click and on hover.
  el.addEventListener("click", (event) => event.stopPropagation());

  const sized = new ResizeObserver(() => {
    if (plot.clientWidth !== width) drawSoon();
  });
  sized.observe(plot);

  function redo(tex: string) {
    const next = readGraph(tex);
    if (!next) {
      note.textContent = "Not a complete function yet. Showing the last one that was.";
      return;
    }
    const first = drawnTex === null;
    drawnTex = tex;
    graph = next;
    note.textContent = next.naturalLog ? "log is drawn as the natural logarithm." : "";
    setCurve();
    if (held) marks = chooseView(f).marks;
    else fit();
    drawSliders();
    if (first) draw();
    else drawSoon();
  }

  return {
    el,
    update: (source) => {
      const tex = withSharedMacros(source);
      window.clearTimeout(timer);
      if (drawnTex === null) return redo(tex);
      if (tex === drawnTex) {
        note.textContent = graph?.naturalLog ? "log is drawn as the natural logarithm." : "";
        return;
      }
      timer = window.setTimeout(() => redo(tex), REDRAW_MS);
    },
    moveTo: (wrap) => {
      const focus = document.activeElement;
      const had = focus instanceof HTMLElement && el.contains(focus) ? focus : null;
      wrap.append(el);
      had?.focus({ preventScroll: true });
    },
    destroy: () => {
      window.clearTimeout(timer);
      cancelAnimationFrame(frame);
      sized.disconnect();
      el.remove();
    },
  };
}
