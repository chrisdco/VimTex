/** Shown when the buffer is empty (CodeMirror placeholder). */
export const EDITOR_PLACEHOLDER =
  "Type math directly — 2^5, \\frac{1}{2}, or display \\[...\\]";

/** Seeded into empty Studio collaborative rooms after first Yjs sync. */
export const STARTER_NOTE = `# VimTex

A shared page for maths notes. Write words as usual, **bold** or *italic* where you want them.

Maths inside a sentence goes between dollars: the quadratic formula $x = \\frac{-b \\pm \\sqrt{b^2 - 4ac}}{2a}$ sits here.

On its own line it needs nothing around it:

\\frac{1}{2} + \\sqrt{x^{2} + 1}

\\int_{0}^{1} \\sqrt{1 - x^{2}} \\, dx = \\frac{\\pi}{4}

Things to try with this note:

- change something and watch the preview
- send the link to a friend and write together
- open the preview's **Test yourself**, or add a sketch
`;
