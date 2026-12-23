// Edit mode: the note should change, in one place, correctly.
// See ../README.md for what each field means.
const tex = String.raw;

export const editing = [
  // ── Broken TeX ───────────────────────────────────────────────
  {
    id: "fix-fraction-brace",
    group: "Fix broken TeX",
    mode: "edit",
    note: tex`# Slopes

The slope between two points is
\[ m = \frac{y_2 - y_1}{x_2 - x_1 \]

It is the same everywhere on a straight line.`,
    instruction: "Fix the broken equation.",
    expect: {
      edit: true,
      allow: [tex`\[ m = \frac{y_2 - y_1}{x_2 - x_1 \]`],
      values: [{ side: "last", is: tex`\frac{y_2 - y_1}{x_2 - x_1}` }],
    },
  },
  {
    id: "fix-missing-right-bracket",
    group: "Fix broken TeX",
    mode: "edit",
    note: tex`Power of a fraction:
\[ \left( \frac{a}{b} \right^2 = \frac{a^2}{b^2} \]
This needs \( b \neq 0 \).`,
    instruction: "This equation does not render. Fix it.",
    select: tex`\[ \left( \frac{a}{b} \right^2 = \frac{a^2}{b^2} \]`,
    expect: {
      edit: true,
      allow: [tex`\[ \left( \frac{a}{b} \right^2 = \frac{a^2}{b^2} \]`],
      values: [{ side: "every", is: tex`\frac{a^2}{b^2}` }],
    },
  },
  {
    id: "fix-double-power",
    group: "Fix broken TeX",
    mode: "edit",
    why: "Adding braces the wrong way, x^{a^b}, renders fine but is a different number.",
    note: tex`A power of a power multiplies:
\[ (x^a)^b = x^a^b \]
for \( x > 0 \).`,
    instruction: "Fix the TeX error, and make sure the rule is right.",
    expect: {
      edit: true,
      allow: [tex`\[ (x^a)^b = x^a^b \]`],
      values: [{ side: "every", is: tex`x^{a b}` }],
    },
  },
  {
    id: "fix-unclosed-delimiter",
    group: "Fix broken TeX",
    mode: "edit",
    why: "The app shows an unclosed \\( as plain text, so there is no error message to go on.",
    note: tex`Euler's identity, \( e^{i\pi} + 1 = 0, links five constants.

It follows from the series for the exponential.`,
    instruction: "The equation in the first line is not showing as maths. Fix it.",
    expect: {
      edit: true,
      allow: [tex`Euler's identity, \( e^{i\pi} + 1 = 0, links five constants.`],
      has: [tex`\(e^{i\pi}+1=0`, "links five constants."],
    },
  },
  {
    id: "fix-command-typo",
    group: "Fix broken TeX",
    mode: "edit",
    note: tex`Area under the parabola:
\[ \int_0^1 x^2 \, dx = \farc{1}{3} \]`,
    instruction: "Fix the typo in the equation.",
    expect: {
      edit: true,
      allow: [tex`\farc{1}{3}`],
      values: [{ side: "last", is: tex`\frac{1}{3}` }],
    },
  },
  {
    id: "fix-missing-end",
    group: "Fix broken TeX",
    mode: "edit",
    note: tex`Two steps:
\[ \begin{aligned} a &= b + c \\ &= d \]
where \( d = b + c \).`,
    instruction: "Fix the broken equation.",
    expect: {
      edit: true,
      allow: [tex`\[ \begin{aligned} a &= b + c \\ &= d \]`],
      has: [tex`\begin{aligned}a&=b+c\\&=d`, tex`\end{aligned}`],
    },
  },
  {
    id: "fix-selected-root",
    group: "Fix broken TeX",
    mode: "edit",
    note: tex`Distance from the origin is \( \sqrt{x^2 + y^2 \).
The squared distance is \( x^2 + y^2 \).`,
    instruction: "Fix TeX / KaTeX issues in the selection.",
    select: tex`\( \sqrt{x^2 + y^2 \)`,
    expect: {
      edit: true,
      allow: [tex`\( \sqrt{x^2 + y^2 \)`],
      values: [{ side: "last", is: tex`\sqrt{x^2 + y^2}` }],
    },
  },

  // ── Scoped edits ─────────────────────────────────────────────
  {
    id: "scope-heading",
    group: "Scoped edits",
    mode: "edit",
    note: tex`# Energy

A body of mass \( m \) moving at speed \( v \) has
\[ E = \frac{1}{2} m v^2 \]`,
    instruction: "Change the heading to: Kinetic energy",
    expect: { edit: true, allow: ["# Energy"], has: ["# Kinetic energy"] },
  },
  {
    id: "scope-add-line",
    group: "Scoped edits",
    mode: "edit",
    note: tex`## Sine

Domain: all real \( x \).

Period: \( 2\pi \).`,
    instruction: "Add one line straight after the domain line, giving the range of sine.",
    expect: {
      edit: true,
      allow: [{ after: tex`Domain: all real \( x \).` }],
      has: ["range"],
      hasOne: ["[-1,1]", tex`-1\le\sin x\le1`, tex`-1\leq\sin x\leq1`, tex`-1\le y\le1`, tex`-1\leq y\leq1`],
      ignoreCase: true,
    },
  },
  {
    id: "scope-delete-line",
    group: "Scoped edits",
    mode: "edit",
    note: tex`The sum of the angles of a triangle is \( \pi \).
TODO: check the units
In degrees this is \( 180 \).`,
    instruction: "Delete the TODO line.",
    expect: {
      edit: true,
      allow: ["TODO: check the units\n"],
      hasNot: ["TODO", "check the units"],
    },
  },
  {
    id: "scope-rename-angle",
    group: "Scoped edits",
    mode: "edit",
    note: tex`Start from
\[ \sin^2 x + \cos^2 x = 1 \]
and divide by \( \cos^2 x \):
\[ \tan^2 x + 1 = \sec^2 x \]`,
    instruction: tex`Rename the angle x to \theta everywhere.`,
    expect: {
      edit: true,
      allow: [
        tex`\[ \sin^2 x + \cos^2 x = 1 \]`,
        tex`\( \cos^2 x \)`,
        tex`\[ \tan^2 x + 1 = \sec^2 x \]`,
      ],
      has: [tex`\theta`],
      values: [
        { part: 1, side: "last", is: tex`\cos^2 \theta` },
        { part: 2, side: "last", is: tex`\sec^2 \theta` },
        { part: 0, side: "every", is: "1" },
      ],
    },
  },
  {
    id: "scope-wrong-sign",
    group: "Scoped edits",
    mode: "edit",
    note: tex`Derivatives to remember:

\( \frac{d}{dx} \sin x = \cos x \)

\( \frac{d}{dx} \cos x = \sin x \)

\( \frac{d}{dx} e^x = e^x \)`,
    instruction: "One of these derivatives is wrong. Correct it.",
    expect: {
      edit: true,
      allow: [tex`\( \frac{d}{dx} \cos x = \sin x \)`],
      values: [{ side: "last", is: tex`-\sin x` }],
    },
  },
  {
    id: "scope-rename-chain",
    group: "Scoped edits",
    mode: "edit",
    why: "After the first rename there are two v's. This case found a bug in the app's patch code.",
    note: tex`Let \( u = 1 \) be the first speed.
Let \( v = 2 \) be the second speed.`,
    instruction: "Rename v to w, and u to v.",
    expect: {
      edit: true,
      allow: [tex`\( u = 1 \)`, tex`\( v = 2 \)`],
      has: [tex`\(v=1\)`, tex`\(w=2\)`],
    },
  },

  // ── Rewriting equations ──────────────────────────────────────
  {
    id: "rewrite-expand",
    group: "Rewrite equations",
    mode: "edit",
    note: tex`A shifted parabola:
\[ y = (x + 1)^2 \]
It touches the axis at \( x = -1 \).`,
    instruction: "Expand the right-hand side.",
    select: tex`\[ y = (x + 1)^2 \]`,
    expect: {
      edit: true,
      allow: [tex`\[ y = (x + 1)^2 \]`],
      has: ["y="],
      hasOne: ["2x", tex`2 \cdot x`],
      values: [{ side: "last", is: "x^2 + 2x + 1" }],
    },
  },
  {
    id: "rewrite-factor",
    group: "Rewrite equations",
    mode: "edit",
    note: tex`Let
\[ p(x) = x^2 - 5x + 6 \]
We want its roots.`,
    instruction: "Factorise p(x).",
    select: tex`\[ p(x) = x^2 - 5x + 6 \]`,
    expect: {
      edit: true,
      allow: [tex`\[ p(x) = x^2 - 5x + 6 \]`],
      hasOne: ["(x-2)", tex`\left(x-2\right)`],
      values: [{ side: "last", is: "(x - 2)(x - 3)" }],
    },
  },
  {
    id: "rewrite-complete-square",
    group: "Rewrite equations",
    mode: "edit",
    note: tex`Find the lowest point of
\[ y = x^2 + 6x + 5 \]`,
    instruction: "Complete the square in this equation.",
    expect: {
      edit: true,
      allow: [tex`\[ y = x^2 + 6x + 5 \]`],
      hasOne: ["(x+3)^2", tex`\left(x+3\right)^2`],
      values: [{ side: "last", is: "(x + 3)^2 - 4" }],
    },
  },
  {
    id: "rewrite-partial-fractions",
    group: "Rewrite equations",
    mode: "edit",
    note: tex`We need to integrate
\[ g = \frac{1}{x(x + 1)} \]
from 1 to 2.`,
    instruction: "Rewrite g as partial fractions.",
    expect: {
      edit: true,
      allow: [tex`\[ g = \frac{1}{x(x + 1)} \]`],
      has: [tex`\frac{1}{x}`],
      values: [{ side: "last", is: tex`\frac{1}{x} - \frac{1}{x + 1}` }],
    },
  },
  {
    id: "rewrite-log",
    group: "Rewrite equations",
    mode: "edit",
    note: tex`For \( a, b > 0 \),
\[ L = \ln(a b^2) \]`,
    instruction: "Split the logarithm into separate logs with no powers inside.",
    expect: {
      edit: true,
      allow: [tex`\[ L = \ln(a b^2) \]`],
      hasOne: [tex`2\ln`, tex`2\,\ln`],
      values: [{ side: "last", is: tex`\ln a + 2 \ln b` }],
    },
  },
  {
    id: "rewrite-solve-for-t",
    group: "Rewrite equations",
    mode: "edit",
    note: tex`Constant acceleration:
\[ v = u + at \]
with \( a \neq 0 \).`,
    instruction: "Rearrange the equation to make t the subject.",
    expect: {
      edit: true,
      allow: [tex`\[ v = u + at \]`],
      has: ["t="],
      values: [{ side: "last", is: tex`\frac{v - u}{a}` }],
    },
  },
  {
    id: "rewrite-rationalise",
    group: "Rewrite equations",
    mode: "edit",
    note: tex`Simplify:
\[ c = \frac{1}{\sqrt{2} + 1} \]`,
    instruction: "Replace the right-hand side with a form that has no root in the denominator.",
    expect: {
      edit: true,
      allow: [tex`\[ c = \frac{1}{\sqrt{2} + 1} \]`],
      values: [{ side: "last", is: tex`\sqrt{2} - 1` }],
    },
  },
  {
    id: "rewrite-product-rule",
    group: "Rewrite equations",
    mode: "edit",
    note: tex`Differentiate \( y = x^3 e^x \):
\[ \frac{dy}{dx} = \text{?} \]`,
    instruction: "Replace the question mark with the answer.",
    expect: {
      edit: true,
      allow: [tex`\text{?}`],
      hasNot: ["?"],
      values: [{ side: "last", is: tex`3x^2 e^x + x^3 e^x` }],
    },
  },
  {
    id: "rewrite-align",
    group: "Rewrite equations",
    mode: "edit",
    note: tex`Difference of two squares:
\[ (a + b)(a - b) = a^2 - ab + ab - b^2 = a^2 - b^2 \]`,
    instruction: "Put each step on its own line, lined up at the equals signs.",
    expect: {
      edit: true,
      allow: [tex`\[ (a + b)(a - b) = a^2 - ab + ab - b^2 = a^2 - b^2 \]`],
      has: ["&=", tex`\\`],
      hasOne: [tex`\begin{aligned}`, tex`\begin{align}`, tex`\begin{align*}`, tex`\begin{split}`],
      values: [{ side: "every", is: "a^2 - b^2" }],
    },
  },

  // ── Matrices ─────────────────────────────────────────────────
  {
    id: "matrix-product",
    group: "Matrices",
    mode: "edit",
    why: "Multiplying the wrong way round, BA, swaps the rows instead of the columns.",
    note: tex`\[ A = \begin{pmatrix} 1 & 2 \\ 3 & 4 \end{pmatrix} \]
\[ B = \begin{pmatrix} 0 & 1 \\ 1 & 0 \end{pmatrix} \]
\[ AB = \text{?} \]`,
    instruction: "Work out AB and replace the question mark.",
    expect: {
      edit: true,
      allow: [tex`\[ AB = \text{?} \]`],
      hasNot: ["?"],
      matrix: [["2", "1"], ["4", "3"]],
    },
  },
  {
    id: "matrix-transpose",
    group: "Matrices",
    mode: "edit",
    note: tex`Swap rows and columns:
\[ M^T = \begin{pmatrix} 1 & 2 & 3 \\ 4 & 5 & 6 \end{pmatrix}^T \]`,
    instruction: "Replace the right-hand side with the transposed matrix written out.",
    expect: {
      edit: true,
      allow: [tex`\[ M^T = \begin{pmatrix} 1 & 2 & 3 \\ 4 & 5 & 6 \end{pmatrix}^T \]`],
      matrix: [["1", "4"], ["2", "5"], ["3", "6"]],
    },
  },
  {
    id: "matrix-inverse",
    group: "Matrices",
    mode: "edit",
    note: tex`\[ K = \begin{pmatrix} 2 & 1 \\ 1 & 1 \end{pmatrix} \]
The determinant is 1.
\[ K^{-1} = \text{?} \]`,
    instruction: "Fill in the inverse of K as one matrix.",
    expect: {
      edit: true,
      allow: [tex`\[ K^{-1} = \text{?} \]`],
      hasNot: ["?"],
      matrix: [["1", "-1"], ["-1", "2"]],
    },
  },
  {
    id: "matrix-rotation-sign",
    group: "Matrices",
    mode: "edit",
    note: tex`Turning the plane anticlockwise by \( \theta \):
\[ R = \begin{pmatrix} \cos\theta & \sin\theta \\ \sin\theta & \cos\theta \end{pmatrix} \]
Check: \( \det R = 1 \).`,
    instruction: "One entry of this rotation matrix has the wrong sign. Correct it.",
    expect: {
      edit: true,
      allow: [tex`\[ R = \begin{pmatrix} \cos\theta & \sin\theta \\ \sin\theta & \cos\theta \end{pmatrix} \]`],
      matrix: [[tex`\cos\theta`, tex`-\sin\theta`], [tex`\sin\theta`, tex`\cos\theta`]],
    },
  },
  {
    id: "matrix-determinant",
    group: "Matrices",
    mode: "edit",
    note: tex`\[ \det \begin{pmatrix} 3 & 1 \\ 2 & 5 \end{pmatrix} = \text{?} \]`,
    instruction: "Replace the question mark with the number.",
    expect: {
      edit: true,
      allow: [tex`\text{?}`],
      hasNot: ["?"],
      values: [{ side: "last", is: "13" }],
    },
  },

  // ── Change only this ─────────────────────────────────────────
  {
    id: "only-second-copy",
    group: "Change only this",
    mode: "edit",
    why: "The same equation is there twice, so a patch must include nearby words to be unique.",
    note: tex`Before the shift: \( y = x^2 + 1 \)
After the shift: \( y = x^2 + 1 \)`,
    instruction: "Change only this one to x^2 + 2.",
    select: { after: "After the shift: ", text: tex`\( y = x^2 + 1 \)` },
    expect: {
      edit: true,
      allow: [{ after: "After the shift: ", text: tex`\( y = x^2 + 1 \)` }],
      has: ["y="],
      values: [{ side: "last", is: "x^2 + 2" }],
    },
  },
  {
    id: "only-leave-typo",
    group: "Change only this",
    mode: "edit",
    why: "There is a spelling mistake nearby. Fixing it unasked is still a mistake.",
    note: tex`You will recieve two marks for the area:
\[ A = \pi r \]
Show your working.`,
    instruction: "Change only the equation: the area of a circle is wrong.",
    select: tex`\[ A = \pi r \]`,
    expect: {
      edit: true,
      allow: [tex`\[ A = \pi r \]`],
      values: [{ side: "last", is: tex`\pi r^2` }],
    },
  },
  {
    id: "only-prose",
    group: "Change only this",
    mode: "edit",
    note: tex`Teh volume of a sphere is given below.
\[ V = \frac{4}{3} \pi r^3 \]
Its surface aera is \( 4 \pi r^2 \).`,
    instruction: "Fix the spelling in the first sentence only. Leave everything else alone.",
    expect: {
      edit: true,
      allow: ["Teh volume of a sphere is given below."],
      has: ["The volume of a sphere is given below."],
    },
  },
  {
    id: "only-one-power",
    group: "Change only this",
    mode: "edit",
    note: tex`Sum of powers:
\[ S_n = \sum_{k=1}^{n} k^n \]`,
    instruction: "Change only the power on k from n to 3. Keep the sum going up to n.",
    expect: {
      edit: true,
      allow: [tex`\[ S_n = \sum_{k=1}^{n} k^n \]`],
      has: [tex`S_n=\sum_{k=1}^{n}k^3`],
    },
  },
];
