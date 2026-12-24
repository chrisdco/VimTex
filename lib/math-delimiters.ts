/**
 * Convert between VimTex math delimiters `\( \)` / `\[ \]` and
 * Markdown/Obsidian/GitHub `$` / `$$`. Does not rewrite bare math.
 */

/** `$x$` / `$$x$$` → `\(x\)` / `\[x\]`. Escaped `\$` is left alone. */
export function markdownDollarsToVimtex(text: string): string {
  let out = "";
  let i = 0;
  while (i < text.length) {
    if (text[i] === "\\" && text[i + 1] === "$") {
      out += "\\$";
      i += 2;
      continue;
    }
    if (text.startsWith("$$", i)) {
      const close = text.indexOf("$$", i + 2);
      if (close === -1) {
        out += text[i]!;
        i += 1;
        continue;
      }
      out += `\\[${text.slice(i + 2, close)}\\]`;
      i = close + 2;
      continue;
    }
    if (text[i] === "$") {
      const close = text.indexOf("$", i + 1);
      if (close === -1) {
        out += text[i]!;
        i += 1;
        continue;
      }
      out += `\\(${text.slice(i + 1, close)}\\)`;
      i = close + 1;
      continue;
    }
    out += text[i]!;
    i += 1;
  }
  return out;
}

/** `\(x\)` / `\[x\]` → `$x$` / `$$x$$`. */
export function vimtexToMarkdownDollars(text: string): string {
  let out = "";
  let i = 0;
  while (i < text.length) {
    if (text.startsWith("\\[", i)) {
      const close = text.indexOf("\\]", i + 2);
      if (close === -1) {
        out += text[i]!;
        i += 1;
        continue;
      }
      out += `$$${text.slice(i + 2, close)}$$`;
      i = close + 2;
      continue;
    }
    if (text.startsWith("\\(", i)) {
      const close = text.indexOf("\\)", i + 2);
      if (close === -1) {
        out += text[i]!;
        i += 1;
        continue;
      }
      out += `$${text.slice(i + 2, close)}$`;
      i = close + 2;
      continue;
    }
    out += text[i]!;
    i += 1;
  }
  return out;
}

export function hasMarkdownDollarMath(text: string): boolean {
  return markdownDollarsToVimtex(text) !== text;
}

/**
 * For text pasted into a note: `$…$` and `$$…$$` as chat apps and Markdown
 * write them. Pandoc's rule keeps prices as they are: maths has no space just
 * inside the dollars, and no digit right after the closing one.
 */
export function pastedDollarsToVimtex(text: string): string {
  return text.replace(
    /\\[\s\S]|\$\$([^$]+?)\$\$|\$(?![\s$])((?:\\.|[^$\\\n])*?(?:\\.|[^$\\\s]))\$(?![\d$])/g,
    (whole, display?: string, inline?: string) => {
      if (display?.trim()) return `\\[${display}\\]`;
      return inline ? `\\(${inline}\\)` : whole;
    },
  );
}
