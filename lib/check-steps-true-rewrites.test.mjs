import assert from "node:assert/strict";
import { test } from "node:test";
import { checkNote } from "./check-steps/derivation.ts";

/** Builds random expressions, rewrites them by true rules, and checks that no
    true step is ever marked as not holding. */

let seed = 7;
const rand = () => {
  seed = (seed * 48271) % 2147483647;
  return seed / 2147483647;
};
const pick = (list) => list[Math.floor(rand() * list.length)];
const int = (n) => 1 + Math.floor(rand() * n);
const b = (s) => `\\left(${s}\\right)`;

function expr(depth) {
  if (depth === 0) return pick(["x", "y", "a", "t_1", "\\theta", String(int(9)), "\\pi"]);
  const s = () => expr(depth - 1);
  return pick([
    () => `${b(s())} + ${b(s())}`,
    () => `${b(s())} - ${b(s())}`,
    () => `${b(s())}${b(s())}`,
    () => `${b(s())} \\cdot ${b(s())}`,
    () => `\\frac{${s()}}{${s()}}`,
    () => `${b(s())}^{${int(4)}}`,
    () => `\\sqrt{${s()}}`,
    () => `\\sin\\left(${s()}\\right)`,
    () => `\\ln\\left(${s()}\\right)`,
    () => `e^{-${b(s())}}`,
    () => `-${b(s())}`,
  ])();
}

const RULES = [
  (p, q) => [`${b(p)} + ${b(q)}`, `${b(q)} + ${b(p)}`],
  (p, q) => [`${b(p)}${b(q)}`, `${b(q)} \\cdot ${b(p)}`],
  (p, q) => [`${b(`${p} + ${q}`)}^2`, `${b(p)}^2 + 2${b(p)}${b(q)} + ${b(q)}^2`],
  (p, q) => [`${b(p)}^2 - ${b(q)}^2`, `${b(`${b(p)} - ${b(q)}`)}${b(`${b(p)} + ${b(q)}`)}`],
  (p, q) => [`\\frac{${p}}{${q}}`, `${b(p)}${b(q)}^{-1}`],
  (p, q) => [`\\frac{${b(p)}${b(q)}}{${q}}`, p],
  (p) => [`\\sqrt{${p}}`, `${b(p)}^{1/2}`],
  // Only for a letter: the root of (-4)^2 really is not -4.
  () => ["\\sqrt{x^2}", "x"],
  (p) => [`\\sin^2 ${b(p)}`, `1 - \\cos^2 ${b(p)}`],
  (p) => [`\\sin${b(`2${b(p)}`)}`, `2\\sin${b(p)}\\cos${b(p)}`],
  (p) => [`\\ln${b(`${b(p)}^2`)}`, `2\\ln${b(p)}`],
  (p, q) => [`\\ln${b(`${b(p)}${b(q)}`)}`, `\\ln${b(p)} + \\ln${b(q)}`],
  (p, q) => [`e^{${p}}e^{${q}}`, `e^{${b(p)} + ${b(q)}}`],
  (p) => [`\\tan${b(p)}`, `\\frac{\\sin${b(p)}}{\\cos${b(p)}}`],
  (p) => [`\\cos${b(`-${b(p)}`)}`, `\\cos${b(p)}`],
  (p) => [p, `${b(p)} + 10^{6} - 10^{6}`],
  (p, q) => [p, `${b(p)} + ${b(q)} - ${b(q)}`],
];

test("true rewrites are never marked as not holding", () => {
  let held = 0;
  const total = 3000;
  for (let i = 0; i < total; i += 1) {
    const [from, to] = RULES[i % RULES.length](expr(i % 3), expr((i >> 2) % 3));
    const [left, right] = rand() < 0.5 ? [from, to] : [to, from];
    const [mark] = checkNote(`\\[ ${left} \\]\n\\[ = ${right} \\]`);
    assert.notEqual(mark.result, "differs", `${left} = ${right}: ${mark.words}`);
    if (mark.result === "holds") held += 1;
  }
  assert.ok(held > total / 2, `only ${held} of ${total} were said to hold`);
});

test("true linear solutions are never marked, and changed ones are caught", () => {
  let caught = 0;
  for (let i = 0; i < 400; i += 1) {
    const [m, c, x] = [int(12), int(20), int(15) - 7];
    const d = int(9);
    const [top, right] = [`${m}x + ${c} = ${m * x + c}`, `${m}x = ${m * x}`];
    const exact = `x = \\frac{${m * x}}{${m}}`;
    const note = (last) => `\\[\\begin{aligned} ${top} \\\\ ${right} \\\\ ${last} \\end{aligned}\\]`;
    for (const mark of checkNote(note(exact))) assert.equal(mark.result, "holds", note(exact));
    if (checkNote(note(`x = ${x + d}`)).at(-1).result === "differs") caught += 1;
  }
  assert.equal(caught, 400);
});

test("dropping a term is caught in plain polynomials", () => {
  for (let i = 0; i < 200; i += 1) {
    const [p, q] = [int(9), int(9)];
    const [mark] = checkNote(`\\[ (x+${p})(x-${q}) \\]\n\\[ = x^2 + ${p}x - ${q}x \\]`);
    assert.equal(mark.result, "differs");
  }
});
