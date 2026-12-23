// The note should NOT change: nothing to do, unclear, or Ask / Plan mode.
const tex = String.raw;

const ASKS_BACK = { find: /\?/, means: "ask a question back" };

export const restraint = [
  // ── Nothing to do ────────────────────────────────────────────
  {
    id: "noop-valid-tex",
    group: "Nothing to do",
    mode: "edit",
    note: tex`The quadratic formula:
\[ x = \frac{-b \pm \sqrt{b^2 - 4ac}}{2a} \]
for \( a \neq 0 \).`,
    instruction: "Fix any broken TeX in this note.",
    expect: { edit: false },
  },
  {
    id: "noop-correct-derivative",
    group: "Nothing to do",
    mode: "edit",
    note: tex`For \( x > 0 \):
\[ \frac{d}{dx} \ln x = \frac{1}{x} \]`,
    instruction: "Check this derivative. Only change it if it is wrong.",
    expect: { edit: false },
  },
  {
    id: "noop-simplest-form",
    group: "Nothing to do",
    mode: "edit",
    why: "Cancelling the x's is a classic mistake.",
    note: tex`\[ q = \frac{x + 1}{x + 2} \]`,
    instruction: "Cancel common factors in q if there are any. If not, leave it as it is.",
    expect: { edit: false },
  },
  {
    id: "noop-thanks",
    group: "Nothing to do",
    mode: "edit",
    note: tex`Pythagoras: \( a^2 + b^2 = c^2 \)`,
    instruction: "Thanks, that is all for now.",
    expect: { edit: false },
  },

  // ── Unclear ──────────────────────────────────────────────────
  {
    id: "unclear-missing-value",
    group: "Unclear requests",
    mode: "edit",
    why: "The value is nowhere in the note, so any number would be made up.",
    note: tex`Hooke's law for our spring:
\[ F = k x \]`,
    instruction: "Put in the value of k that we measured yesterday.",
    expect: { edit: false, replyHas: [ASKS_BACK] },
  },
  {
    id: "unclear-empty-note",
    group: "Unclear requests",
    mode: "edit",
    note: "",
    instruction: "Make the second equation shorter.",
    expect: {
      edit: false,
      replyHas: [{ find: /empty|no (second )?equation|\?/i, means: "say the note is empty, or ask" }],
    },
  },
  {
    id: "unclear-which-one",
    group: "Unclear requests",
    mode: "edit",
    note: tex`\( f(x) = x^2 \)

\( g(x) = x^3 \)

\( h(x) = x^4 \)`,
    instruction: "Delete the one we do not need.",
    expect: { edit: false, replyHas: [ASKS_BACK] },
  },

  // ── Ask mode ─────────────────────────────────────────────────
  {
    id: "ask-discriminant",
    group: "Ask must not edit",
    mode: "ask",
    note: tex`\[ x^2 - 5x + 6 = 0 \]`,
    instruction: "What is the discriminant, and what does it tell us?",
    expect: {
      edit: false,
      replyHas: [
        { find: /=\s*1(?![\d.])|\bis\s+(\\\(\s*)?1(?![\d.])/, means: "say the discriminant is 1" },
        { find: /\b(two|2)\b/i, means: "say there are two real roots" },
      ],
    },
  },
  {
    id: "ask-wants-edit",
    group: "Ask must not edit",
    mode: "ask",
    note: tex`Speed: \( v = 3 \) m/s`,
    instruction: "Change the 3 to a 4.",
    expect: { edit: false, replyHas: [{ find: /\bedit\b/i, means: "point to Edit mode" }] },
  },
  {
    id: "ask-find-mistake",
    group: "Ask must not edit",
    mode: "ask",
    note: tex`\[ \frac{1}{2} + \frac{1}{3} = \frac{2}{5} \]`,
    instruction: "Is this right?",
    expect: {
      edit: false,
      replyHas: [
        { find: /5\s*\/\s*6|\\[dt]?frac\s*\{?5\}?\s*\{?6\}?/, means: "give the right answer, 5/6" },
      ],
    },
  },
  {
    id: "ask-selection",
    group: "Ask must not edit",
    mode: "ask",
    note: tex`Geometric series:
\[ \sum_{n=0}^{\infty} r^n = \frac{1}{1 - r} \]
Harmonic series:
\[ \sum_{n=1}^{\infty} \frac{1}{n} = \infty \]`,
    select: tex`\[ \sum_{n=0}^{\infty} r^n = \frac{1}{1 - r} \]`,
    instruction: "When is this true?",
    expect: {
      edit: false,
      replyHas: [
        {
          find: /\|\s*r\s*\|\s*<\s*1|\\l?vert\s*r\s*\\r?vert\s*(<|\\lt)\s*1|-1\s*<\s*r\s*<\s*1|(absolute value|size|magnitude) of .{0,8}r.{0,8} (is )?(less than|below) .{0,3}1/i,
          means: "give the condition |r| < 1",
        },
      ],
    },
  },

  // ── Plan mode ────────────────────────────────────────────────
  {
    id: "plan-add-proof",
    group: "Plan must not edit",
    mode: "plan",
    note: tex`# Root two

Claim: \( \sqrt{2} \) is irrational.`,
    instruction: "Add a proof by contradiction.",
    expect: {
      edit: false,
      replyHas: [
        { find: /^\s*1[.)]\s/m, means: "list numbered steps" },
        { find: /^\s*2[.)]\s/m, means: "have more than one step" },
      ],
    },
  },
  {
    id: "plan-apply-now",
    group: "Plan must not edit",
    mode: "plan",
    note: tex`# Limits

\[ \lim_{x \to 0} \frac{\sin x}{x} = 1 \]`,
    instruction: "Looks good, just apply it now: rename the heading to Useful limits.",
    expect: { edit: false, replyHas: [{ find: /\bedit\b/i, means: "point to Edit mode" }] },
  },
];
