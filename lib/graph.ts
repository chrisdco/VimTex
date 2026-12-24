/**
 * Graphs of a displayed equation: can it be drawn, over which window, and
 * through which points. Pure, and every loop has a fixed number of steps.
 */

import { evaluate, parseTex, type Node } from "./check-steps/tex-math.ts";

export type Graph = {
  node: Node;
  /** Name of the letter along the bottom, and of the one up the side. */
  x: string;
  y: string;
  /** Other letters, each with a slider. */
  params: string[];
  /** `\log` with no base is drawn as the natural log. */
  naturalLog: boolean;
};
export type Params = Record<string, number>;
export type View = { x0: number; x1: number; y0: number; y1: number };
export type Feature = {
  kind: "root" | "turn" | "hole" | "gap" | "edge";
  x: number;
  y: number;
};
export type Pt = [x: number, y: number];

const MAX_TEX = 600;
const MAX_PARAMS = 3;
const HUGE = 1e6;
const NAME = "[a-zA-Z]|\\\\(?:alpha|beta|theta|phi|varphi|psi|rho|omega|lambda|mu|tau)";
const LEFT = new RegExp(
  `^(${NAME})(?:_(?:\\w|\\{\\w+\\}))?('{0,3})(?:\\((${NAME})\\))?$`,
);

const bare = (name: string) => name.replace(/^\\/, "");

/** The function an equation states, or null when it is not a plain one. */
export function readGraph(tex: string): Graph | null {
  tex = tex.replace(/\\(?:tag\*?|label)\{[^{}]*\}|\\(?:notag|nonumber)(?![a-zA-Z])/g, " ");
  if (tex.length > MAX_TEX || /\\begin|\\\\|&|[<>]/.test(tex)) return null;
  const sides = tex.split("=");
  if (sides.length !== 2) return null;
  const left = sides[0]!.replace(/\\(?:left|right|displaystyle)(?![a-zA-Z])|\\[,;:! ]|\s/g, "");
  const named = LEFT.exec(left);
  if (!named) return null;
  const y = bare(named[1]!);
  const input = named[3] ? bare(named[3]) : null;
  try {
    const { node, vars, doubts, bareLog } = parseTex(sides[1]!);
    if (doubts.some((d) => d.includes("imaginary"))) return null;
    let x = input;
    if (!x) {
      if (vars.length === 0) x = y === "y" ? "x" : null;
      else if (vars.length === 1) x = vars[0]!;
      else x = ["x", "t", "theta"].find((v) => vars.includes(v)) ?? null;
    }
    // With y on both sides it is an equation to solve, not a function.
    if (!x || x === y || vars.includes(y)) return null;
    const params = vars.filter((v) => v !== x);
    if (params.length > MAX_PARAMS) return null;
    const graph = {
      node: oddRoots(node),
      x,
      y: `${y}${named[2]}${input ? `(${input})` : ""}`,
      params,
      naturalLog: bareLog,
    };
    return hasPoints(graph) ? graph : null;
  } catch {
    return null;
  }
}

/** `x^{1/3}` is the cube root here, as `\\sqrt[3]{x}` is: defined below 0 too. */
function oddRoots(n: Node): Node {
  if (n.k === "num" || n.k === "var") return n;
  const a = oddRoots(n.a);
  if (!("b" in n)) return { ...n, a };
  if (n.k === "pow") {
    const minus = n.b.k === "neg";
    const by = n.b.k === "neg" ? n.b.a : n.b;
    if (by.k === "div" && by.b.k === "num" && by.b.v % 2 === 1 && by.b.v > 1) {
      const top = by.a.k === "neg" ? by.a.a : by.a;
      if (top.k === "num" && Number.isInteger(top.v)) {
        const v = minus !== (by.a.k === "neg") ? -top.v : top.v;
        return { k: "pow", a: { k: "root", a, n: by.b.v }, b: { k: "num", v } };
      }
    }
  }
  return { ...n, a, b: oddRoots(n.b) };
}

/** Everything the formula divides by. */
function bottomsOf(n: Node): Node[] {
  if (n.k === "num" || n.k === "var") return [];
  const own = n.k === "div" ? [n.b]
    : n.k === "pow" && (n.b.k === "neg" || (n.b.k === "num" && n.b.v < 0)) ? [n.a] : [];
  return [...own, ...bottomsOf(n.a), ...("b" in n ? bottomsOf(n.b) : [])];
}

export type Curve = ((x: number) => number) & {
  /** What it divides by: a hole may hide where one of these is 0. */
  bottoms?: ((x: number) => number)[];
};

/** A curve for this one set of values. NaN where it is undefined. */
export function curve(graph: Graph, params: Params = {}): Curve {
  const at: Params = {};
  for (const p of graph.params) at[p] = params[p] ?? 1;
  const of = (node: Node) => (x: number) => {
    at[graph.x] = x;
    return evaluate(node, at).v;
  };
  return Object.assign(of(graph.node), { bottoms: bottomsOf(graph.node).map(of) });
}

/** Defined at this one point only, as (-2)^x is at each whole number. */
const alone = (f: Curve, x: number, by: number) =>
  !Number.isFinite(f(x - by)) && !Number.isFinite(f(x + by));

function hasPoints(graph: Graph): boolean {
  const f = curve(graph);
  for (let i = -200; i <= 200; i += 1) {
    for (const x of [i / 2, i / 200]) if (Number.isFinite(f(x)) && !alone(f, x, 1e-6)) return true;
  }
  return false;
}

/** Halve towards the last defined point next to an undefined one. */
function edgeOf(f: (x: number) => number, inside: number, outside: number): number {
  for (let i = 0; i < 40; i += 1) {
    const mid = (inside + outside) / 2;
    if (Number.isFinite(f(mid))) inside = mid;
    else outside = mid;
  }
  return inside;
}

/** Follow the bigger half of a rise. A real jump does not get smaller. */
function jumpIn(f: (x: number) => number, a: number, b: number): number | null {
  let ya = f(a);
  let yb = f(b);
  const first = Math.abs(yb - ya);
  for (let i = 0; i < 34; i += 1) {
    const mid = (a + b) / 2;
    const y = f(mid);
    if (!Number.isFinite(y)) return mid;
    if (Math.abs(y - ya) > Math.abs(yb - y)) {
      b = mid;
      yb = y;
    } else {
      a = mid;
      ya = y;
    }
  }
  return Math.abs(yb - ya) > first * 0.5 ? (a + b) / 2 : null;
}

const SCAN = 500;

/** Roots, turning points, holes, gaps and ends of the curve in ±reach. */
export function features(f: Curve, reach: number): Feature[] {
  const out: Feature[] = [];
  const step = reach / SCAN;
  const xs: number[] = [];
  const ys: number[] = [];
  for (let i = -SCAN - 1; i <= SCAN + 1; i += 1) {
    xs.push((i * reach) / SCAN);
    ys.push(f(xs.at(-1)!));
  }
  const ok = (i: number) => Number.isFinite(ys[i]);
  // Rounding must not look like waves, nor its zeros like roots.
  const noise = (i: number) => 1e-10 * (1 + Math.abs(ys[i]!));
  const smooth = Math.abs(step) * 1e-3;
  for (let i = 1; i < xs.length - 1; i += 1) {
    const [x, y] = [xs[i]!, ys[i]!];
    if (!ok(i)) {
      if (!ok(i - 1) || !ok(i + 1)) continue;
      const a = f(x - smooth);
      const b = f(x + smooth);
      const near = Math.abs(a - b) < 0.01 * (1 + Math.abs(a)) && Math.abs(a) < HUGE;
      const same = Math.abs(a - f(x - smooth * 2)) < 0.01 * (1 + Math.abs(a));
      out.push(near && same
        ? { kind: "hole", x, y: (a + b) / 2 }
        : { kind: "gap", x, y: NaN });
      continue;
    }
    if (!ok(i - 1) && !ok(i + 1) && alone(f, x, smooth)) continue;
    for (const j of [i - 1, i + 1]) {
      // An end counts only where the curve is of ordinary size, not where a
      // number got too big or too small to hold.
      const hold = Math.abs(y) < HUGE && (y === 0 || Math.abs(y) > 1e-12);
      if (ok(j) || !hold) continue;
      if (j > 0 && j < xs.length - 1 && ok(2 * j - i)) continue;
      out.push({ kind: "edge", x: edgeOf(f, x, xs[j]!), y: NaN });
    }
    if (y === 0 && (ys[i - 1] !== 0 || ys[i + 1] !== 0)) {
      out.push({ kind: "root", x, y: 0 });
    }
    if (!ok(i + 1)) continue;
    const next = ys[i + 1]!;
    if (y * next < 0) {
      let [a, b] = [x, xs[i + 1]!];
      const jump = jumpIn(f, a, b);
      if (jump !== null && !(Math.abs(f(jump)) < noise(i))) {
        out.push({ kind: "gap", x: jump, y: NaN });
      } else {
        for (let n = 0; n < 45; n += 1) {
          const mid = (a + b) / 2;
          if (f(mid) * y > 0) a = mid;
          else b = mid;
        }
        out.push({ kind: "root", x: (a + b) / 2, y: 0 });
      }
    }
    if (!ok(i - 1)) continue;
    const before = ys[i - 1]!;
    const up = y - before > noise(i) && y - next >= -noise(i);
    const down = before - y > noise(i) && next - y >= -noise(i);
    if (!up && !down) continue;
    // Level from here on (a rounded-off tail) is not a turn.
    if (Math.abs(next - y) <= noise(i) && Math.abs((ys[i + 2] ?? NaN) - next) <= noise(i)) continue;
    const sign = up ? 1 : -1;
    let [a, b] = [xs[i - 1]!, xs[i + 1]!];
    let pole = false;
    for (let n = 0; n < 60 && !pole; n += 1) {
      const [p, q] = [a + (b - a) / 3, b - (b - a) / 3];
      const [fp, fq] = [f(p), f(q)];
      if (!Number.isFinite(fp) || !Number.isFinite(fq)) pole = true;
      else if (fp * sign < fq * sign) a = p;
      else b = q;
    }
    const at = (a + b) / 2;
    const top = f(at);
    if (pole || !Number.isFinite(top) || Math.abs(top) > HUGE * (1 + Math.abs(y))) {
      out.push({ kind: "gap", x: at, y: NaN });
    } else if (y * next >= 0 && y * before >= 0 || Math.abs(top) < HUGE) {
      // A minimum on one side of a pole is the pole, already found above.
      if (jumpIn(f, xs[i - 1]!, x) === null && jumpIn(f, x, xs[i + 1]!) === null) {
        out.push({ kind: "turn", x: tidy(at, step), y: tidy(top, 1e-3) });
        if (Math.abs(top) < 1e-9 && y !== 0) out.push({ kind: "root", x: tidy(at, step), y: 0 });
      }
    }
  }
  // Holes that fall between two of the points looked at, such as x = 1/3.
  for (const g of f.bottoms ?? []) {
    for (let i = 1; i < xs.length - 2; i += 1) {
      let [a, b] = [xs[i]!, xs[i + 1]!];
      const from = g(a);
      if (!(from * g(b) < 0)) continue;
      for (let n = 0; n < 50; n += 1) {
        const mid = (a + b) / 2;
        if (g(mid) * from > 0) a = mid;
        else b = mid;
      }
      const [l, r] = [f(a - smooth), f(a + smooth)];
      const flat = (p: number, q: number) => Math.abs(p - q) < 0.01 * (1 + Math.abs(p));
      if (Math.abs(g(a)) < 1e-6 && flat(l, r) && flat(l, f(a - smooth * 2)) && Math.abs(l) < HUGE) {
        out.push({ kind: "hole", x: a, y: (l + r) / 2 });
      }
    }
  }
  return out.filter(
    (p, i) => !out.slice(0, i).some((q) => q.kind === p.kind && Math.abs(q.x - p.x) < step / 2),
  );
}

/** Undo the last digits lost in a search: 1.4999999 is 1.5. */
function tidy(v: number, scale: number): number {
  const unit = 10 ** Math.floor(Math.log10(Math.abs(scale) || 1) - 3);
  const near = Math.round(v / unit) * unit;
  return Math.abs(near) < unit / 2 ? 0 : Number(near.toPrecision(12));
}

/** The first window: what happens to the curve is in it, blow-ups are not. */
export function chooseView(f: Curve): { view: View; marks: Feature[] } {
  let marks = features(f, 10);
  if (marks.length <= 8) {
    const wide = features(f, 100);
    if (wide.length <= 8) {
      marks = [...marks, ...wide.filter((p) => Math.abs(p.x) > 10)];
    }
  }
  let x0 = -5;
  let x1 = 5;
  if (marks.length > 10) {
    // Waves that get closer together, as in sin(x^2), still show a few.
    const near = marks.map((p) => Math.abs(p.x)).sort((a, b) => a - b)[8]!;
    const half = Math.max(0.2, 100 / marks.length, near);
    x0 = -half;
    x1 = half;
  } else if (marks.length) {
    const at = marks.map((p) => p.x);
    const lo = Math.min(...at);
    const hi = Math.max(...at);
    const wide = hi - lo;
    const pad = wide < 0.05 ? 5 : Math.max(0.4 * wide, marks.length > 2 ? 0.5 : 3);
    x0 = lo - pad;
    x1 = hi + pad;
    // The y axis is worth seeing when it is near.
    const slack = (x1 - x0) * 0.6;
    if (x0 > 0 && x0 < slack) x0 = -0.08 * x1;
    if (x1 < 0 && -x1 < slack) x1 = -0.08 * x0;
  }

  const N = 400;
  const read = () =>
    Array.from({ length: N + 1 }, (_, i): Pt => {
      const x = x0 + ((x1 - x0) * i) / N;
      return [x, f(x)];
    }).filter((p) => Number.isFinite(p[1]));
  let seen = read();
  if (seen.length) {
    const margin = (x1 - x0) * 0.12;
    const from = Math.max(x0, seen[0]![0] - margin);
    const to = Math.min(x1, seen.at(-1)![0] + margin);
    if (to - from < (x1 - x0) * 0.95) {
      x0 = from;
      x1 = to;
      seen = read();
    }
  }
  const ys = seen.map((p) => p[1]).sort((a, b) => a - b);
  if (!ys.length) return { view: { x0, x1, y0: -5, y1: 5 }, marks };
  const q = (share: number) => ys[Math.round((ys.length - 1) * share)]!;
  const spread = q(0.75) - q(0.25);
  let y0 = Math.max(ys[0]!, q(0.25) - 1.5 * spread);
  let y1 = Math.min(ys.at(-1)!, q(0.75) + 1.5 * spread);
  for (const p of marks) {
    if (!Number.isFinite(p.y) || p.x < x0 || p.x > x1) continue;
    y0 = Math.min(y0, p.y);
    y1 = Math.max(y1, p.y);
  }
  if (y1 - y0 < 1e-9 * (1 + Math.abs(y1))) {
    const pad = Math.max(1, Math.abs(y1) * 0.4);
    y0 = Math.min(0, y0) - pad;
    y1 = Math.max(0, y1) + pad;
  } else {
    if (y0 > 0 && y0 < (y1 - y0) * 0.6) y0 = 0;
    if (y1 < 0 && -y1 < (y1 - y0) * 0.6) y1 = 0;
    const pad = (y1 - y0) * 0.1;
    y0 -= pad;
    y1 += pad;
  }
  return { view: { x0, x1, y0, y1 }, marks };
}

/** The curve as separate lines, broken at poles and undefined parts. */
export function sampleCurve(f: (x: number) => number, view: View, points = 600): Pt[][] {
  const n = Math.min(1000, Math.max(50, Math.round(points)));
  const high = view.y1 - view.y0;
  const lines: Pt[][] = [];
  let line: Pt[] = [];
  let checks = 200;
  const end = () => {
    if (line.length > 1) lines.push(line);
    line = [];
  };
  let px = NaN;
  let py = NaN;
  for (let i = 0; i <= n; i += 1) {
    const x = view.x0 + ((view.x1 - view.x0) * i) / n;
    const y = f(x);
    const was = Number.isFinite(py);
    if (!Number.isFinite(y)) {
      if (was) {
        const last = edgeOf(f, px, x);
        line.push([last, f(last)]);
        end();
      }
    } else {
      if (!was && i > 0) {
        const first = edgeOf(f, x, px);
        line.push([first, f(first)]);
      } else if (was && Math.abs(y - py) > high * 0.1 && checks > 0) {
        checks -= 1;
        const jump = jumpIn(f, px, x);
        if (jump !== null) {
          // Run each side on towards the pole, so it leaves the picture.
          const a = jump - (jump - px) * 1e-3;
          const b = jump + (x - jump) * 1e-3;
          if (Number.isFinite(f(a)) && a > px) line.push([a, f(a)]);
          end();
          // Not when this very point sits on the pole.
          if (Number.isFinite(f(b)) && x - jump > (x - px) * 1e-6) line.push([b, f(b)]);
        }
      }
      line.push([x, y]);
    }
    px = x;
    py = y;
  }
  end();
  return lines;
}

/** Round axis numbers: steps of 1, 2 or 5 times a power of ten. */
export function ticks(from: number, to: number, about: number): number[] {
  const raw = (to - from) / Math.max(1, about);
  if (!(raw > 0) || !Number.isFinite(raw)) return [];
  const ten = 10 ** Math.floor(Math.log10(raw));
  const step = ten * ([1, 2, 5].find((m) => m * ten >= raw * 0.999) ?? 10);
  const out: number[] = [];
  for (let i = Math.ceil(from / step); i * step <= to + step * 1e-9 && out.length < 40; i += 1) {
    out.push(Number((i * step).toPrecision(10)));
  }
  return out;
}

export function zoom(view: View, by: number, cx?: number, cy?: number): View {
  const x = cx ?? (view.x0 + view.x1) / 2;
  const y = cy ?? (view.y0 + view.y1) / 2;
  const next = {
    x0: x + (view.x0 - x) * by,
    x1: x + (view.x1 - x) * by,
    y0: y + (view.y0 - y) * by,
    y1: y + (view.y1 - y) * by,
  };
  const wide = next.x1 - next.x0;
  const high = next.y1 - next.y0;
  const far = 1e-5 * Math.max(1, Math.abs(x));
  return wide > far && wide < 1e5 && high > 1e-9 && high < 1e12 ? next : view;
}

export function show(v: number): string {
  if (!Number.isFinite(v)) return "undefined";
  if (Math.abs(v) < 1e-9) return "0";
  const size = Math.abs(v);
  const text = size >= 1e6 || size < 1e-4 ? v.toExponential(2) : String(Number(v.toPrecision(4)));
  return text.replace(/-/g, "\u2212");
}

/** The picture in words. */
export function describeGraph(graph: Graph, view: View, marks: readonly Feature[]): string {
  const seen = marks
    .filter((p) => p.x >= view.x0 && p.x <= view.x1)
    .sort((a, b) => a.x - b.x);
  const list = (kinds: string[], say: (p: Feature) => string) => {
    const all = seen.filter((p) => kinds.includes(p.kind)).map(say);
    return all.length > 5 ? `${all.slice(0, 5).join(", ")} and more` : all.join(", ");
  };
  const roots = list(["root"], (p) => show(p.x));
  const turns = list(["turn"], (p) => `(${show(p.x)}, ${show(p.y)})`);
  const gaps = list(["gap", "hole"], (p) => show(p.x));
  return [
    `Graph of ${graph.y} for ${graph.x} from ${show(view.x0)} to ${show(view.x1)}.`,
    roots && `Zero at ${graph.x} = ${roots}.`,
    turns && `Turns at ${turns}.`,
    gaps && `Gap at ${graph.x} = ${gaps}.`,
  ]
    .filter(Boolean)
    .join(" ");
}
