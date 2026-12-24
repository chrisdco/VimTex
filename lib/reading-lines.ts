/**
 * Reading width (Studio Live view): find lines that are one display equation
 * followed by a `%` comment, so the comment can sit beside the equation.
 * Pure text work; the note itself is never changed.
 */
export type EquationComment = {
  /** Start of the line. */
  lineFrom: number;
  /** Start of the `\[ … \]` span. */
  mathFrom: number;
  /** End of the `\[ … \]` span; the comment (with its leading space) starts here. */
  mathTo: number;
  /** End of the comment, which is the end of the line. */
  to: number;
};

/** A lone `\[ … \]` or `$$ … $$`, then a comment with some text in it. */
const EQUATION_THEN_COMMENT = /^(\s*)(\\\[(?:\\(?!\])[\s\S]|[^\\%])*\\\]|\$\$(?:\\[\s\S]|[^\\%$])+\$\$)\s*%\s*\S/;

export function equationCommentAt(
  line: string,
  lineFrom: number,
): EquationComment | null {
  const match = EQUATION_THEN_COMMENT.exec(line);
  if (!match) return null;
  const mathFrom = lineFrom + match[1]!.length;
  return {
    lineFrom,
    mathFrom,
    mathTo: mathFrom + match[2]!.length,
    to: lineFrom + line.length,
  };
}

/** The equation is showing its TeX because the caret is in it (or at its edge). */
export function isEquationOpen(eq: EquationComment, caret: number): boolean {
  return caret >= eq.mathFrom && caret <= eq.mathTo;
}
