const ENVIRONMENT = /^\\begin\{(align|aligned|alignat|gather|gathered|split|eqnarray|equation)(\*?)\}([\s\S]*)\\end\{\1\2\}$/;

/** Rows of a display equation: split at `\\` outside braces and environments. */
export function splitRows(tex: string): string[] {
  const env = tex.trim().match(ENVIRONMENT);
  const body = env ? env[3]!.replace(/^\s*\{\d+\}/, "") : tex.trim();
  const rows: string[] = [];
  let level = 0;
  let from = 0;
  for (const m of body.matchAll(/\\begin(?=\{)|\\end(?=\{)|\\\\(?:\s*\[[^\]]*\])?|\\.|[{}]/g)) {
    if (m[0] === "{" || m[0] === "\\begin") level += 1;
    else if (m[0] === "}" || m[0] === "\\end") level -= 1;
    else if (m[0].startsWith("\\\\") && level === 0) {
      rows.push(body.slice(from, m.index));
      from = m.index + m[0].length;
    }
  }
  rows.push(body.slice(from));
  if (rows.length > 1 && !rows[rows.length - 1]!.trim()) rows.pop();
  return rows;
}

/** Linking words that do not end a derivation. */
export const PLAIN_WORDS =
  /^(?:[\s.,;:()!-]|\b(?:so|then|hence|thus|therefore|and|which|that|gives?|giving|is|we|get|have|this|means?|now|next|by|expand(?:ing|ed)?|simplif(?:y|ying|ied)|factor(?:is|iz)?(?:e|ing|ed)?|collect(?:ing)?|like|terms|the|brackets?|out|algebra|rearrang(?:e|ing)|cancel(?:l?ing)?|common|both|sides|multiply(?:ing)?|divid(?:e|ing)|add(?:ing)?|subtract(?:ing)?|tidy(?:ing)?|up|as|before|again|or)\b)*$/i;
