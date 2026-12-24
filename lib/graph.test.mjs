import assert from "node:assert/strict";
import { test } from "node:test";
import {
  chooseView, curve, describeGraph, features, readGraph, sampleCurve, ticks, zoom,
} from "./graph.ts";

import { matchEquations } from "./graph-views.ts";

const plan = (tex, params) => {
  const graph = readGraph(tex);
  assert.ok(graph, `${tex} can be drawn`);
  const f = curve(graph, params);
  const { view, marks } = chooseView(f);
  return { graph, f, view, marks, lines: sampleCurve(f, view) };
};
const xs = (marks, kind) =>
  marks.filter((m) => m.kind === kind).map((m) => Number(m.x.toFixed(4)) + 0).sort((a, b) => a - b);
const inside = (view, x) => x > view.x0 && x < view.x1;

test("reads plain functions of one variable", () => {
  for (const tex of [
    "y = x^2 - 3x", "f(x) = \\sin x", "y = \\frac{1}{x}.", "y = 3", "f'(x) = 2x",
    "f\\left(x\\right) = e^{-x^2}", "A = \\pi r^2", "y = |x|", "x = 2t + 1",
  ]) assert.ok(readGraph(tex), tex);
  assert.equal(readGraph("A = \\pi r^2").x, "r");
});

test("leaves everything else alone", () => {
  for (const tex of [
    "", "x^2", "y =", "= x", "x = 2", "y = x + y", "x^2 + y^2 = 1", "a = b = x", "E = mc^2",
    "y = \\int_0^1 x \\, dx", "y = x \\\\ z", "\\begin{aligned} y &= x \\end{aligned}",
    "y = \\sqrt{-1 - x^2}", "y = a x^4 + b x^3 + c x^2 + g", "y = x^2, x > 0", "y = alert(x)",
    "y = i x", "f(x) = \\sum_{n} x^n", "y = \\text{height}", "f(x, z) = x",
  ]) assert.equal(readGraph(tex), null, tex);
});

test("a parabola: roots and the turning point are found and in view", () => {
  const { view, marks, lines, graph } = plan("y = x^2 - 3x");
  assert.deepEqual(xs(marks, "root"), [0, 3]);
  assert.deepEqual(xs(marks, "turn"), [1.5]);
  assert.ok(inside(view, 0) && inside(view, 3) && view.y0 < -2.25);
  assert.equal(lines.length, 1);
  assert.match(describeGraph(graph, view, marks), /Zero at x = 0, 3\. Turns at \(1\.5, −2\.25\)/);
});

test("features far from the origin are brought into view", () => {
  const { view, marks } = plan("y = x^2 - 50x");
  assert.deepEqual(xs(marks, "root"), [0, 50]);
  assert.ok(inside(view, 50) && view.y0 < -625);
});

test("poles break the line and do not stretch the window", () => {
  const one = plan("y = \\frac{1}{x}");
  assert.equal(one.lines.length, 2);
  assert.deepEqual(xs(one.marks, "gap"), [0]);
  assert.ok(one.view.y1 < 10);
  const two = plan("y = \\frac{1}{(x-1)(x+2)}");
  assert.equal(two.lines.length, 3);
  assert.deepEqual(xs(two.marks, "gap"), [-2, 1]);
  const third = plan("y = \\frac{1}{3x - 1}");
  assert.equal(third.lines.length, 2);
  assert.deepEqual(xs(third.marks, "gap"), [0.3333]);
  assert.deepEqual(xs(third.marks, "root"), []);
  const square = plan("y = \\frac{1}{x^2}");
  assert.ok(square.view.y1 < 50, String(square.view.y1));
  const tan = plan("y = \\tan x");
  assert.ok(tan.lines.length >= 4 && tan.view.y1 < 20);
  for (const line of tan.lines) {
    for (let i = 1; i < line.length; i += 1) assert.ok(line[i][1] >= line[i - 1][1], "tan only rises");
  }
});

test("a steep but whole curve is not broken", () => {
  assert.equal(plan("y = 500x").lines.length, 1);
  assert.equal(plan("y = \\arctan(400x)").lines.length, 1);
  assert.equal(plan("y = x^3").lines.length, 1);
});

test("a hole is marked where the line has one point missing", () => {
  const { marks, view } = plan("y = \\frac{x^2 - 1}{x - 1}");
  assert.deepEqual(xs(marks, "hole"), [1]);
  assert.ok(inside(view, 1));
});

test("square roots and logs start where they are defined", () => {
  const root = plan("y = \\sqrt{x - 2}");
  assert.ok(Math.abs(root.lines[0][0][0] - 2) < 1e-6);
  assert.equal(root.lines.length, 1);
  const half = plan("y = \\sqrt{4 - x^2}");
  assert.ok(Math.abs(half.lines[0].at(-1)[0] - 2) < 1e-6);
  assert.ok(half.view.x0 > -5 && half.view.x1 < 5);
  assert.ok(plan("y = \\sqrt{x - 50}").view.x1 > 50);
  const log = plan("y = \\ln x");
  assert.ok(log.view.x0 > -2 && log.view.y0 > -10);
});

test("constants and waves", () => {
  const flat = plan("y = 3");
  assert.deepEqual(flat.marks, []);
  assert.ok(flat.view.y0 < 0 && flat.view.y1 > 3);
  const same = plan("y = \\sin^2 x + \\cos^2 x");
  assert.deepEqual(same.marks, []);
  const wave = plan("y = \\sin x");
  assert.ok(wave.view.y0 < -1 && wave.view.y1 > 1 && wave.view.x1 > 3 && wave.view.x1 < 20);
  assert.ok(plan("y = \\sin(20x)").view.x1 < 3);
});

test("letters other than the variable are sliders that start at 1", () => {
  const { graph } = plan("y = ax^2 + b");
  assert.deepEqual(graph.params, ["a", "b"]);
  assert.equal(curve(graph)(2), 5);
  assert.equal(curve(graph, { a: -1, b: 0 })(2), -4);
});

test("axis numbers are round, and zoom has limits", () => {
  assert.deepEqual(ticks(-1.2, 4.2, 5), [0, 2, 4]);
  assert.deepEqual(ticks(0, 0.3, 3), [0, 0.1, 0.2, 0.3]);
  assert.deepEqual(ticks(1, 1, 5), []);
  let view = { x0: -5, x1: 5, y0: -5, y1: 5 };
  assert.deepEqual(zoom(view, 0.5), { x0: -2.5, x1: 2.5, y0: -2.5, y1: 2.5 });
  for (let i = 0; i < 500; i += 1) view = zoom(view, 0.5);
  assert.ok(view.x1 > view.x0);
  for (let i = 0; i < 500; i += 1) view = zoom(view, 2);
  assert.ok(view.x1 < 1e6);
});

test("nasty input ends quickly", () => {
  const nasty = [
    "y = x^{x^{x^{x^{x}}}}", "y = \\sin(\\frac{1}{x})", "y = \\tan(1000x)", "y = \\frac{1}{\\sin(99x)}",
    `y = ${"\\sin(".repeat(20)}x${")".repeat(20)}`, `y = ${"(".repeat(5000)}x`,
    `y = ${Array(100).fill("x").join("+")}`, `y = ${"\\sqrt{".repeat(3000)}`,
    "y = 10^{300} x^{300}", "y = \\exp(\\exp(\\exp(x)))", "y = |x|^{-0.5}",
  ];
  for (const tex of nasty) {
    const start = performance.now();
    const graph = readGraph(tex);
    if (graph) {
      const f = curve(graph);
      const { view } = chooseView(f);
      assert.ok(Object.values(view).every(Number.isFinite) && view.x1 > view.x0 && view.y1 > view.y0, tex);
      sampleCurve(f, view, 1e9);
    }
    assert.ok(performance.now() - start < 1000, `${tex.slice(0, 40)} was slow`);
  }
  let calls = 0;
  const noisy = (x) => { calls += 1; return Math.sin(x * 1e6) * 1e3; };
  features(noisy, 10);
  sampleCurve(noisy, { x0: -5, x1: 5, y0: -1, y1: 1 }, 1e9);
  assert.ok(calls < 400_000, String(calls));
});

test("a graph follows its equation when the blocks around it change", () => {
  assert.deepEqual(matchEquations(["y = x"], ["y = x^2"], [0]), [0]);
  assert.deepEqual(matchEquations(["y = x^2"], ["a = b", "y = x^2"], [0]), [1]);
  assert.deepEqual(matchEquations(["a = b", "y = x^2"], ["y = x^2 + 1"], [1]), [0]);
  assert.deepEqual(matchEquations(["y = x^2"], [], [0]), [-1]);
  assert.deepEqual(matchEquations(["y = x^2", "z = 4"], ["z = 4"], [0]), [-1]);
});

test("holes between the points looked at are found, with their height", () => {
  for (const [tex, x, y] of [
    ["y = \\frac{3x^2 - x}{3x - 1}", 0.3333, 0.3333],
    ["y = \\frac{x^2 - 2}{x - \\sqrt{2}}", 1.4142, 2.8284],
    ["y = \\frac{x - \\pi}{x - \\pi}", 3.1416, 1],
  ]) {
    const { marks } = plan(tex);
    assert.deepEqual(xs(marks, "hole"), [x], tex);
    assert.ok(Math.abs(marks.find((m) => m.kind === "hole").y - y) < 1e-3, tex);
    assert.deepEqual(xs(marks, "gap"), [], tex);
  }
  assert.deepEqual(xs(plan("y = \\frac{1}{3x - 1}").marks, "hole"), []);
  assert.deepEqual(xs(plan("y = \\cot x").marks, "hole"), []);
});

test("an odd root written as a power goes below zero, as \\sqrt[3] does", () => {
  const value = (tex, x) => curve(readGraph(tex))(x);
  assert.ok(Math.abs(value("y = x^{1/3}", -8) + 2) < 1e-9);
  assert.ok(Math.abs(value("y = x^{\\frac{2}{3}}", -8) - 4) < 1e-9);
  assert.ok(Math.abs(value("y = x^{-1/3}", -8) + 0.5) < 1e-9);
  assert.ok(Number.isNaN(value("y = x^{1/2}", -8)));
  assert.ok(Number.isNaN(value("y = x^{3/4}", -8)));
});

test("a function defined only at single points is not a curve there", () => {
  assert.equal(readGraph("y = (-2)^x"), null);
  const { view, marks } = plan("y = x^x");
  assert.deepEqual(xs(marks, "edge"), [0]);
  assert.ok(view.x0 > -5 && view.y1 < 100);
});

test("a numbered equation can be drawn, and sin(x^2) shows its waves", () => {
  assert.ok(readGraph("y = x^2 \\tag{1}"));
  assert.ok(readGraph("y = x^2 \\label{eq:a}"));
  assert.ok(plan("y = \\sin(x^2)").view.x1 > 2);
});
