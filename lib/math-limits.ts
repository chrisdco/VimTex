/**
 * Keeps one equation from freezing the page.
 *
 * KaTeX limits how many macros it expands, not how much they produce, so a
 * short equation that defines its own macros can grow without end. Here every
 * macro an equation defines draws on one shared budget of produced tokens.
 */

export const MAX_EQUATION_CHARS = 10_000;
const MAX_MACRO_TOKENS = 2_000;
/** Time that equations defining macros may take together, however many there are. */
const MACRO_TIME_MS = 1_000;
const MACRO_TIME_WINDOW_MS = 10_000;

export const TOO_LONG = "This equation is too long to show";

const DEFINES_MACROS =
  /\\(?:[egx]?def|(?:future)?let|(?:re)?newcommand|providecommand)(?![a-zA-Z])/;

export function definesMacros(tex: string): boolean {
  return DEFINES_MACROS.test(tex);
}

let macroTimeUsed = 0;
let windowEnds = 0;

/** False when the page has just spent its share on such equations; ask later. */
export function hasMacroTime(now = performance.now()): boolean {
  if (now >= windowEnds) {
    macroTimeUsed = 0;
    windowEnds = now + MACRO_TIME_WINDOW_MS;
  }
  return macroTimeUsed < MACRO_TIME_MS;
}

export function spendMacroTime(ms: number): void {
  macroTimeUsed += ms;
}

type Token = { text: string };
/** A macro as KaTeX keeps it once it has read the definition. */
export type Expansion = {
  /** Last token first, as KaTeX keeps them. */
  tokens: Token[];
  numArgs: number;
  delimiters?: string[][];
  unexpandable?: boolean;
};
type Expander = {
  consumeArgs(count: number, delimiters?: string[][]): Token[][];
};

function isExpansion(value: unknown): value is Expansion {
  return (
    typeof value === "object" &&
    value !== null &&
    Array.isArray((value as Expansion).tokens)
  );
}

/** `#1`…`#9` replaced by the arguments and `##` by `#`; token order unchanged. */
function substitute(tokens: Token[], args: Token[][]): Token[] | null {
  const parts: Token[][] = [];
  for (let i = tokens.length - 1; i >= 0; i -= 1) {
    const token = tokens[i]!;
    if (token.text !== "#") {
      parts.push([token]);
      continue;
    }
    i -= 1;
    const next = tokens[i];
    const arg = next && args[Number(next.text) - 1];
    if (next?.text === "#") parts.push([next]);
    else if (arg) parts.push(arg);
    else return null;
  }
  return parts.reverse().flat();
}

/**
 * Fresh `macros` option for one KaTeX call; do not share between equations.
 * `known` are macros the equation may use without defining them, by name with
 * the backslash. They draw on the same budget. `onSpend` hears of every use.
 */
export function budgetedMacros(
  known: Record<string, Expansion> = {},
  onSpend: (count: number) => void = () => {},
): Record<string, string> {
  let left = MAX_MACRO_TOKENS;
  const spend = (count: number) => {
    left -= count;
    onSpend(count);
    if (left < 0) throw new Error(TOO_LONG);
  };

  const guard = (macro: Expansion) => (expander: Expander) => {
    if (macro.numArgs === 0) {
      spend(macro.tokens.length + 1);
      return macro;
    }
    const args = expander.consumeArgs(macro.numArgs, macro.delimiters);
    let size = 1;
    for (let i = macro.tokens.length - 1; i >= 0; i -= 1) {
      const isPlace = macro.tokens[i]!.text === "#" && i > 0;
      const arg = isPlace && args[Number(macro.tokens[i - 1]!.text) - 1];
      if (isPlace) i -= 1;
      size += arg ? arg.length : 1;
    }
    // Before building the result: one step alone can already be huge.
    spend(size);
    const tokens = substitute(macro.tokens, args);
    if (!tokens) throw new Error("Not a valid argument number");
    return { tokens, numArgs: 0 };
  };

  const start = Object.fromEntries(
    Object.entries(known).map(([name, macro]) => [name, guard(macro)]),
  );
  return new Proxy(start as Record<string, unknown>, {
    set(target, name, value: unknown) {
      if (isExpansion(value) && !value.unexpandable) {
        spend(value.tokens.length);
        target[name as string] = guard(value);
      } else {
        target[name as string] = value;
      }
      return true;
    },
  }) as Record<string, string>;
}
