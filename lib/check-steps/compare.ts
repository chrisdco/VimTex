import { evaluate, type Expr, type Point, type Val } from "./tex-math.ts";

/** Compare two expressions by working both out at the same fixed points. */

export type Example = { at: Point; left: number; right: number };
export type Comparison =
  | { kind: "same"; logBase?: number }
  | { kind: "different"; example: Example }
  | { kind: "unsure"; why: string; example?: Example };

const POINTS = 48;
const MIN_VALID = 10;

/** Small seeded generator, so the same maths always gets the same answer. */
function random(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Points with two decimals: positive small, positive larger, then mixed signs. */
export function samplePoints(vars: string[]): Point[] {
  if (vars.length === 0) return [{}];
  const next = random(20260723);
  const points: Point[] = [];
  for (let i = 0; i < POINTS; i += 1) {
    const p: Point = {};
    for (const name of vars) {
      const size = i % 3 === 1 ? 1 + next() * 14 : 0.15 + next() * 2.9;
      const sign = i % 3 === 2 && next() < 0.6 ? -1 : 1;
      p[name] = (sign * (Math.round(size * 100) + (Math.round(size * 100) % 50 === 0 ? 7 : 0))) / 100;
    }
    points.push(p);
  }
  return points;
}

/** Whole numbers people can check in their head, tried first for the example. */
function friendlyPoints(vars: string[]): Point[] {
  return [
    [2, 3, 5, 7, 4, 6, 9, 8],
    [1, 2, 3, 4, 5, 6, 7, 8],
    [3, 2, 4, 5, 7, 6, 8, 9],
    [4, 9, 1, 2, 3, 5, 6, 7],
  ].map((row) => Object.fromEntries(vars.map((v, i) => [v, row[i]!])));
}

export function relate(a: Val, b: Val): "same" | "different" | "unclear" | "undefined" {
  if (Number.isNaN(a.v) || Number.isNaN(b.v)) return "undefined";
  const gap = Math.abs(a.v - b.v);
  const size = Math.max(Math.abs(a.v), Math.abs(b.v));
  const noise = a.e + b.e;
  if (gap <= 1e-9 * size + 64 * noise) {
    // Agreement that is only rounding noise says nothing.
    return noise > 1e-5 * size && size > 0 && noise > 1e-9 ? "unclear" : "same";
  }
  if (gap > 1e-5 * size && gap > 1e5 * noise) return "different";
  return "unclear";
}

function compareAt(a: Expr, b: Expr, logBase: number): Comparison {
  const vars = [...new Set([...a.vars, ...b.vars])].sort();
  const points = samplePoints(vars);
  let same = 0;
  let different = 0;
  let unclear = 0;
  let example: Example | undefined;
  const tryAt = (p: Point) => {
    const left = evaluate(a.node, p, logBase);
    const right = evaluate(b.node, p, logBase);
    return { left, right, r: relate(left, right) };
  };
  for (const p of points) {
    const { left, right, r } = tryAt(p);
    if (r === "same") same += 1;
    else if (r === "unclear") unclear += 1;
    else if (r === "different") {
      different += 1;
      example ??= { at: p, left: left.v, right: right.v };
    }
  }
  const valid = same + different + unclear;
  if (valid < (vars.length ? MIN_VALID : 1)) {
    return { kind: "unsure", why: "too few points where both sides have a value" };
  }
  if (unclear > 0) return { kind: "unsure", why: "the numbers are too close to call" };
  if (different === 0) return { kind: "same" };
  if (same > 0) {
    return {
      kind: "unsure",
      why: "it agrees at some points and not at others, so it may depend on a sign or a range",
      example,
    };
  }
  for (const p of friendlyPoints(vars)) {
    const { left, right, r } = tryAt(p);
    if (r === "different") {
      example = { at: p, left: left.v, right: right.v };
      break;
    }
  }
  return { kind: "different", example: example! };
}

/** Are the two sides equal wherever both can be worked out? */
export function compare(a: Expr, b: Expr): Comparison {
  if (!a.bareLog && !b.bareLog) return compareAt(a, b, Math.E);
  const tries = [Math.E, 10, 2].map((base) => ({ base, c: compareAt(a, b, base) }));
  if (tries.every((t) => t.c.kind === "same")) return { kind: "same" };
  const hit = tries.find((t) => t.c.kind === "same");
  if (hit) return { kind: "same", logBase: hit.base };
  return tries.find((t) => t.c.kind === "unsure")?.c ?? tries[0]!.c;
}

/** Could the gap come from rounding a number? 3.14 for pi, 33 for 100/3. */
export function maybeRounded(a: Expr, b: Expr, ex: Example): boolean {
  const gap = Math.abs(ex.left - ex.right);
  const size = Math.max(Math.abs(ex.left), Math.abs(ex.right));
  if (a.decimal || b.decimal) return gap <= 0.15 * size;
  if (a.vars.length || b.vars.length) return false;
  const whole = (n: number) => Math.abs(n - Math.round(n)) < 1e-9;
  return whole(ex.left) !== whole(ex.right) && gap <= 0.51;
}
