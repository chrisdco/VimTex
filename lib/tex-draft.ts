/**
 * Makes half-typed TeX renderable, so the preview can follow the writing
 * instead of falling back to source between every two keystrokes.
 *
 * `\begin{aligned} x &= \frac{1` becomes
 * `\begin{aligned} x &= \frac{1}{}\end{aligned}`.
 */

type Open =
  | { kind: "brace" }
  | { kind: "left" }
  | { kind: "env"; name: string };

const closer = (open: Open) =>
  open.kind === "brace"
    ? "}"
    : open.kind === "left"
      ? "\\right."
      : `\\end{${open.name}}`;

/**
 * Close everything still open. With `eager`, a brace left open inside a cell
 * is closed at the cell's end, which mends a brace missing mid-equation.
 */
function balance(tex: string, eager: boolean): string {
  const stack: Open[] = [];
  let out = "";
  let i = 0;
  const closeBraces = () => {
    while (stack.at(-1)?.kind === "brace") out += closer(stack.pop()!);
  };
  while (i < tex.length) {
    const rest = tex.slice(i, i + 40);
    const ch = tex[i]!;
    let take = 1;
    if (ch === "%") {
      const end = tex.indexOf("\n", i);
      i = end === -1 ? tex.length : end;
      continue;
    }
    if (ch === "\\") {
      const env = rest.match(/^\\(begin|end)(?![a-zA-Z])(?:\{([a-zA-Z*]*)(\})?)?/);
      const side = rest.match(/^\\(left|right)(?![a-zA-Z])\s*(\\?.)?/);
      if (env) {
        // Its name is still being typed: nothing after it can be read yet.
        if (!env[3] || !env[2]) break;
        if (env[1] === "begin") stack.push({ kind: "env", name: env[2] });
        else {
          if (eager) closeBraces();
          const top = stack.at(-1);
          if (top?.kind !== "env" || top.name !== env[2]) break;
          stack.pop();
        }
        take = env[0].length;
      } else if (side) {
        if (!side[2]) break;
        if (side[1] === "left") stack.push({ kind: "left" });
        else {
          if (eager) closeBraces();
          if (stack.at(-1)?.kind === "left") stack.pop();
        }
        take = side[0].length;
      } else {
        if (rest[1] === "\\" && eager) closeBraces();
        take = 2;
      }
    } else if (ch === "&" && eager) {
      closeBraces();
    } else if (ch === "{") {
      stack.push({ kind: "brace" });
    } else if (ch === "}") {
      if (stack.at(-1)?.kind !== "brace") {
        i += 1;
        continue;
      }
      stack.pop();
    }
    out += tex.slice(i, i + take);
    i += take;
  }
  return out + stack.reverse().map(closer).join("");
}

/**
 * Renderable guesses for unfinished TeX, best first. `caret` is where in `tex`
 * the writing happens; the text there is what is most likely unfinished.
 */
export function draftsOf(tex: string, caret = tex.length): string[] {
  const at = Math.max(0, Math.min(caret, tex.length));
  const before = tex.slice(0, at);
  const after = tex.slice(at);
  const out = new Set<string>();
  const add = (head: string) => {
    // `{}` stands in for arguments not typed yet: `x^`, `\frac{1}`, `\frac{1`.
    for (const args of ["", "{}", "{}{}", "}{}"]) {
      for (const eager of [false, true]) {
        out.add(balance(head + args + after, eager));
      }
    }
  };
  add(before);
  // `\lam` on the way to `\lambda`, or a lone backslash.
  const command = before.match(/\\[a-zA-Z]*$/);
  if (command) add(before.slice(0, command.index));
  return [...out].filter((draft) => draft.trim().length > 0);
}
