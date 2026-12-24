/** KaTeX's parse errors in words a student can act on. */
const RULES: Array<[RegExp, (m: RegExpMatchArray) => string]> = [
  [/Undefined control sequence: (\\[a-zA-Z]+|\\.)/, (m) => `${m[1]} is not a command here. Check the spelling.`],
  [/No such environment: ([^\s]+)/, (m) => `There is no environment called "${m[1]}".`],
  [
    /Mismatch: \\begin\{([^}]*)\} matched by \\end\{([^}]*)\}/,
    (m) => `\\begin{${m[1]}} is closed by \\end{${m[2]}}. The names must match.`,
  ],
  [/Expected & or \\\\ or \\cr or \\end/, () => "A \\begin{…} has no matching \\end{…}."],
  [/Expected 'EOF', got '\\end'/, () => "This \\end{…} has no \\begin{…} before it."],
  [/Expected 'EOF', got '&'/, () => "& only works inside aligned, cases or a matrix. For the sign itself write \\&."],
  [/Expected 'EOF', got '}'/, () => "There is one } too many."],
  [/Expected 'EOF', got '\\right'/, () => "\\right has no \\left before it."],
  [/Expected 'EOF', got '#'/, () => "# is special in TeX. For the sign itself write \\#."],
  [/Expected '\\right'/, () => "\\left has no matching \\right."],
  [/Unexpected end of input in a macro argument/, () => "Something is missing at the end: a } or the next {…}, like the second one in \\frac{a}{b}."],
  [/Expected '}', got 'EOF'/, () => "A { is never closed with }."],
  [/Expected group (?:after|as (?:argument to|superscript|subscript)) '?(\\?[^' ]+)'?/, (m) => `${m[1]} needs something after it, like ${m[1]}{x}.`],
  [/Double superscript/, () => "Two ^ in a row. Use braces, like x^{a^b}."],
  [/Double subscript/, () => "Two _ in a row. Use braces, like x_{a_b}."],
  [/Can't use function '\$' in math mode/, () => "Take the $ out. This is already maths."],
];

export function plainMathError(message: string): string {
  const text = message.replace(/[\u0332\u0331]/g, "");
  for (const [pattern, say] of RULES) {
    const match = text.match(pattern);
    if (match) return say(match);
  }
  return text.replace(/^KaTeX parse error: /, "");
}
