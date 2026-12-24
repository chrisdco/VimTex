/**
 * Splits an AI answer into blocks and inline pieces for the chat.
 *
 * With `live`, the text is still arriving: a marker whose other half has not
 * come yet is drawn as what it is about to be (`**bo` is bold, `\(x^` is a
 * formula) or held back, so raw markers never flash. Blocks before the last
 * one do not change while text is added, so they need no redraw.
 */
import { looksLikeTexSnippet } from "./chat-math.ts";

export type AnswerBlock = {
  kind: "text" | "heading" | "item" | "code" | "math" | "rule";
  text: string;
  /** List items: `•` or `3.` */
  marker?: string;
  /** List items: nesting, from 0. */
  depth?: number;
};

export type Inline =
  | { kind: "text" | "code"; text: string }
  | { kind: "strong" | "em"; children: Inline[] }
  | { kind: "math"; tex: string; display: boolean; open?: true };

const FENCE = /^\s*```\s*([\w+-]*)\s*$/;
const HEADING = /^\s{0,3}#{1,6}\s+(.+?)\s*#*$/;
const ITEM = /^(\s*)(?:([-*+•])|(\d{1,3})[.)])\s+(\S.*)$/;
const RULE = /^\s{0,3}(?:-{3,}|\*{3,}|_{3,})\s*$/;
const MATHS_ENV =
  /^(?:align(?:ed|at)?|gather(?:ed)?|equation|split|cases|array|[bBpvV]?(?:small)?matrix)\*?$/;
/** A last line that is only the start of a marker: `-`, `2`, `##`, "```la". */
const HALF_MARKER = /^\s*(?:[-*+•_]+|\d{1,3}[.)]?|#{1,6}|`{1,3}[\w+-]*)\s*$/;
/** `@@@PATCH` on its way: the note edit itself is never part of the answer. */
const HALF_EDIT = /@@{0,2}[A-Z]*$/;

/** Is display maths still open after this line? */
function displayOpenAfter(line: string, open: boolean): boolean {
  for (let i = 0; i < line.length; i += 1) {
    const two = line.slice(i, i + 2);
    if (two === "\\[") open = true;
    else if (two === "\\]") open = false;
    else if (two === "$$") open = !open;
    else if (line[i] !== "\\") continue;
    i += 1;
  }
  return open;
}

/** `text` without a last line or word that cannot be read yet. */
export function holdHalfMarkers(text: string): string {
  const cut = text.replace(HALF_EDIT, "");
  const start = cut.lastIndexOf("\n") + 1;
  return HALF_MARKER.test(cut.slice(start)) ? cut.slice(0, start) : cut;
}

export function splitAnswer(raw: string, live = false): AnswerBlock[] {
  const lines = raw.replace(/\r\n?/g, "\n").split("\n");
  // Inside a code block a lone `-` or `2` is code, so only hold outside one.
  const fences = lines.filter((line) => FENCE.test(line)).length;
  if (live) {
    const last = lines.pop()!;
    if (fences % 2 === 0) lines.push(holdHalfMarkers(last));
    else if (!/^\s*`{1,3}$/.test(last)) lines.push(last);
  }
  const blocks: AnswerBlock[] = [];
  let current = null as AnswerBlock | null;
  let open = false;
  let blank = false;

  const add = (block: AnswerBlock) => {
    blocks.push(block);
    current = block;
    open = displayOpenAfter(block.text, false);
    blank = false;
  };

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]!;
    const into: AnswerBlock | null = current;
    if (into && open) {
      if (!line.trim()) {
        // A closer that never came must not swallow the rest of the answer.
        const ahead = lines.slice(i).join("\n");
        const close = ahead.search(/\\\]|\$\$/);
        const next = ahead.indexOf("\\[");
        if (close === -1 || (next !== -1 && next < close)) {
          current = null;
          open = false;
        }
        continue;
      }
      into.text += `\n${line}`;
      open = displayOpenAfter(line, true);
      continue;
    }
    const fence = line.match(FENCE);
    if (fence) {
      let end = i + 1;
      while (end < lines.length && !/^\s*```\s*$/.test(lines[end]!)) end += 1;
      const text = lines.slice(i + 1, end).join("\n");
      const tex =
        /^(latex|tex|math|katex)?$/i.test(fence[1]!) && /\\[a-zA-Z([{]|\$/.test(text);
      if (text.trim() || !live) {
        blocks.push({ kind: tex ? "math" : "code", text });
      }
      current = null;
      i = end;
      continue;
    }
    if (!line.trim()) {
      blank = true;
      continue;
    }
    if (RULE.test(line)) {
      blocks.push({ kind: "rule", text: "" });
      current = null;
      continue;
    }
    const heading = line.match(HEADING);
    if (heading) {
      add({ kind: "heading", text: heading[1]! });
      current = null;
      open = false;
      continue;
    }
    const item = line.match(ITEM);
    if (item) {
      add({
        kind: "item",
        text: item[4]!,
        marker: item[3] ? `${item[3]}.` : "•",
        depth: Math.min(3, Math.floor(item[1]!.replace(/\t/g, "  ").length / 2)),
      });
      continue;
    }
    if (into && (!blank || (into.kind === "item" && /^\s{2,}/.test(line)))) {
      into.text += `\n${into.kind === "item" ? line.trim() : line}`;
      open = displayOpenAfter(line, false);
      blank = false;
      continue;
    }
    add({ kind: "text", text: line });
  }
  return blocks;
}

function closerOf(text: string, from: number, close: string): number {
  for (let i = from; i < text.length; i += 1) {
    if (text.startsWith(close, i)) return i;
    if (text[i] === "\\") i += 1;
  }
  return -1;
}

/** Where `**` closes, past any formula or code in between. */
function strongEnd(text: string, from: number, mark: string): number {
  for (let i = from; i < text.length; i += 1) {
    if (text.startsWith(mark, i)) {
      // `***both***` is bold around italic: the last two stars close the bold.
      return text[from] === "*" && text[i + 2] === "*" ? i + 1 : i;
    }
    const two = text.slice(i, i + 2);
    if (two === "\\(" || two === "\\[") {
      const end = closerOf(text, i + 2, two === "\\(" ? "\\)" : "\\]");
      if (end === -1) return -1;
      i = end + 1;
    } else if (text[i] === "\\") i += 1;
  }
  return -1;
}

const stripDelimiters = (tex: string) =>
  tex.trim().replace(/^(?:\\[([]|\$\$?)\s*|\s*(?:\\[)\]]|\$\$?)$/g, "");

export function parseInline(text: string, live = false): Inline[] {
  const out: Inline[] = [];
  let buf = "";
  let i = 0;
  const flush = () => {
    if (buf) out.push({ kind: "text", text: buf });
    buf = "";
  };
  const push = (piece: Inline) => {
    flush();
    out.push(piece);
  };
  /** Maths from `from`; returns where reading goes on. */
  const math = (from: number, close: string, display: boolean): number => {
    const end = closerOf(text, from, close);
    const written = text.slice(from, end === -1 ? text.length : end);
    // A lone backslash at the end is the start of a command, or of the closer.
    const tex =
      end === -1 ? written.replace(/(?<!\\)((?:\\\\)*)\\$/, "$1") : written;
    if (end !== -1) push({ kind: "math", tex, display });
    else if (tex.trim()) push({ kind: "math", tex, display, open: true });
    return end === -1 ? text.length : end + close.length;
  };

  while (i < text.length) {
    const ch = text[i]!;
    const two = text.slice(i, i + 2);
    const rest = text.slice(i);
    if (two === "\\(" || two === "\\[") {
      const display = two === "\\[";
      i = math(i + 2, display ? "\\]" : "\\)", display);
      continue;
    }
    const command = ch === "\\" && rest.match(/^\\(textbf|textit|emph)\{([^{}\n]+)\}/);
    if (command) {
      const kind = command[1] === "textbf" ? "strong" : "em";
      push({ kind, children: parseInline(command[2]!) });
      i += command[0].length;
      continue;
    }
    // A whole environment written without \[ and \] around it.
    const env = /^\\begin\{([a-z]+\*?)\}/.exec(rest)?.[1];
    if (env && MATHS_ENV.test(env)) {
      const close = `\\end{${env}}`;
      const end = text.indexOf(close, i);
      if (end !== -1) {
        push({ kind: "math", tex: text.slice(i, end + close.length), display: true });
        i = end + close.length;
        continue;
      }
      if (live) {
        push({ kind: "math", tex: rest, display: true, open: true });
        break;
      }
    }
    if (ch === "\\") {
      if (live && rest.length === 1) break;
      buf += /[*_$%#&`]/.test(rest[1] ?? "") ? rest[1] : two;
      i += 2;
      continue;
    }
    if (two === "$$" && (live || closerOf(text, i + 2, "$$") !== -1)) {
      i = math(i + 2, "$$", true);
      continue;
    }
    if (ch === "$") {
      // As Pandoc reads it, so prices stay prices.
      const pair = rest.match(/^\$(?!\s)((?:\\.|[^$\\\n])*?(?:\\.|[^$\\\s]))\$(?!\d)/);
      if (pair) {
        push({ kind: "math", tex: pair[1]!, display: false });
        i += pair[0].length;
        continue;
      }
      const price = /^\$(?:\s|\d[\d.,]*(?:\s|[.,;:)]?$))/.test(rest);
      if (live && !price && !rest.includes("\n") && !rest.slice(1).includes("$")) {
        i = math(i + 1, "$", false);
        continue;
      }
    }
    if (ch === "`") {
      const end = text.indexOf("`", i + 1);
      const code = text.slice(i + 1, end === -1 ? text.length : end);
      if (end !== -1 && !code) {
        buf += two;
        i += 2;
        continue;
      }
      if ((end !== -1 || live) && !code.includes("\n")) {
        if (looksLikeTexSnippet(code)) {
          const tex = stripDelimiters(code);
          const open = end === -1 ? ({ open: true } as const) : {};
          if (tex) push({ kind: "math", tex, display: false, ...open });
        } else if (code) push({ kind: "code", text: code });
        i = end === -1 ? text.length : end + 1;
        continue;
      }
    }
    if ((two === "**" || two === "__") && /\S|^$/.test(rest[2] ?? "")) {
      const end = strongEnd(text, i + 2, two);
      if (end !== -1 || live) {
        // One star of the closing pair may be here already.
        const inner =
          end === -1 ? rest.slice(2).replace(/[*_]$/, "") : text.slice(i + 2, end);
        const children = parseInline(inner, live && end === -1);
        if (children.length > 0) push({ kind: "strong", children });
        i = end === -1 ? text.length : end + 2;
        continue;
      }
    }
    if (ch === "*" && two !== "**" && !/\w/.test(text[i - 1] ?? "")) {
      const em = rest.match(/^\*([^*\s](?:[^*\n]*[^*\s])?)\*/);
      if (em) {
        push({ kind: "em", children: parseInline(em[1]!) });
        i += em[0].length;
        continue;
      }
      if (live && /^\*(?:$|[^\s*][^*\n]*$)/.test(rest)) {
        const children = parseInline(rest.slice(1), true);
        if (children.length > 0) push({ kind: "em", children });
        break;
      }
    }
    if (ch === "_" && !/\w/.test(text[i - 1] ?? "")) {
      const em = rest.match(/^_([^_\s](?:[^_\n]*[^_\s])?)_(?!\w)/);
      if (em) {
        push({ kind: "em", children: parseInline(em[1]!) });
        i += em[0].length;
        continue;
      }
    }
    buf += ch;
    i += 1;
  }
  // A bare command whose name or argument is still arriving: `\frac{1`.
  if (live) {
    const bare = buf.match(/\\[a-zA-Z]+(?:\{[^{}]*\})*(?:\{[^}]*)?$/);
    if (bare) buf = buf.slice(0, bare.index);
  }
  flush();
  return out;
}
