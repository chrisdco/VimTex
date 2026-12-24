/**
 * Longest `{…}` / `[…]` group followed in auto-detected math. Without a limit,
 * a line of unclosed braces rescans to its end for each one.
 */
const MAX_GROUP_CHARS = 2_000;

export function consumeBraced(text: string, from: number): number {
  if (text[from] !== "{") return from;
  let depth = 0;
  let i = from;
  const limit = Math.min(text.length, from + MAX_GROUP_CHARS);
  while (i < limit) {
    const ch = text[i];
    if (ch === "\\" && i + 1 < text.length) {
      i += 2;
      continue;
    }
    if (ch === "{") depth += 1;
    else if (ch === "}") {
      depth -= 1;
      if (depth === 0) return i + 1;
    }
    i += 1;
  }
  return from;
}

export function consumeBracketed(text: string, from: number): number {
  if (text[from] !== "[") return from;
  let depth = 0;
  let i = from;
  const limit = Math.min(text.length, from + MAX_GROUP_CHARS);
  while (i < limit) {
    const ch = text[i];
    if (ch === "\\" && i + 1 < text.length) {
      i += 2;
      continue;
    }
    if (ch === "[") depth += 1;
    else if (ch === "]") {
      depth -= 1;
      if (depth === 0) return i + 1;
    }
    i += 1;
  }
  return from;
}

export function consumeTeXSuffix(text: string, from: number): number {
  let i = from;
  while (i < text.length) {
    if (text[i] === "[") {
      const next = consumeBracketed(text, i);
      if (next === i) break;
      i = next;
      continue;
    }
    if (text[i] === "{") {
      const next = consumeBraced(text, i);
      if (next === i) break;
      i = next;
      continue;
    }
    if (text[i] === "^" || text[i] === "_") {
      i += 1;
      if (text[i] === "{") {
        const next = consumeBraced(text, i);
        if (next === i) break;
        i = next;
        continue;
      }
      if (text[i] !== undefined) {
        i += 1;
        continue;
      }
      break;
    }
    break;
  }
  return i;
}
