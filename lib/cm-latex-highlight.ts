import {
  Decoration,
  type DecorationSet,
  EditorView,
  ViewPlugin,
  type ViewUpdate,
} from "@codemirror/view";
import { RangeSetBuilder } from "@codemirror/state";
import { textOf } from "./live-panes";
import { findCommentStart, parseDraft } from "./render-note";

type MarkKind =
  | "comment"
  | "command"
  | "structure"
  | "environment"
  | "envName"
  | "mathDelim"
  | "bracket"
  | "number"
  | "operator"
  | "align"
  | "escape"
  | "string"
  | "specialChar";

const MARK_CLASS: Record<MarkKind, string> = {
  comment: "cm-latexComment",
  command: "cm-latexCommand",
  structure: "cm-latexStructure",
  environment: "cm-latexEnvironment",
  envName: "cm-latexEnvName",
  mathDelim: "cm-latexMathDelim",
  bracket: "cm-latexBracket",
  number: "cm-latexNumber",
  operator: "cm-latexOperator",
  align: "cm-latexAlign",
  escape: "cm-latexEscape",
  string: "cm-latexString",
  specialChar: "cm-latexSpecialChar",
};

const PRIORITY: Record<MarkKind, number> = {
  comment: 10,
  string: 9,
  environment: 8,
  envName: 7,
  structure: 6,
  command: 5,
  mathDelim: 5,
  escape: 4,
  specialChar: 4,
  align: 3,
  operator: 3,
  bracket: 2,
  number: 1,
};

type Span = { from: number; to: number; kind: MarkKind };

const STRUCTURE_COMMANDS = new Set([
  "title",
  "author",
  "date",
  "maketitle",
  "section",
  "subsection",
  "subsubsection",
  "paragraph",
  "chapter",
  "part",
  "documentclass",
  "usepackage",
  "label",
  "ref",
  "eqref",
  "cite",
  "bibliography",
  "bibliographystyle",
  "tableofcontents",
  "abstract",
  "thanks",
  "footnote",
  "marginpar",
]);

const TEXT_COMMANDS = new Set([
  "text",
  "textbf",
  "textit",
  "emph",
  "texttt",
  "textrm",
  "textsf",
  "textsc",
  "underline",
  "mathrm",
  "mathbf",
  "mathit",
  "mathsf",
  "mathtt",
  "operatorname",
]);

const COMMAND_RE = /\\[@a-zA-Z]+/g;
const ENV_NAME_RE = /\\(?:begin|end)\{([a-zA-Z*]+)\}/g;
const MATH_DELIM_RE = /\\(?:\(|\)|\[|\])/g;
const BRACKET_RE = /[{}[\]]/g;
const NUMBER_RE = /\b\d+(?:\.\d+)?\b/g;
const OPERATOR_RE = /[\^_]/g;
const ALIGN_RE = /&/g;
const ESCAPE_RE = /\\\\/g;
const SPECIAL_CHAR_RE = /\\[%&#$]/g;
const HEADING_RE = /^#{1,6}\s+\S/;
const HEADING_LINE = Decoration.line({ class: "cm-noteHeading" });
const TEXT_STRING_RE = new RegExp(
  `\\\\(?:${[...TEXT_COMMANDS].join("|")})\\{([^}]*)\\}`,
  "g",
);

function addMatches(
  spans: Span[],
  text: string,
  base: number,
  re: RegExp,
  kind: MarkKind,
) {
  re.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = re.exec(text)) !== null) {
    spans.push({
      from: base + match.index,
      to: base + match.index + match[0].length,
      kind,
    });
  }
}

function addCommandMatches(spans: Span[], text: string, base: number) {
  COMMAND_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = COMMAND_RE.exec(text)) !== null) {
    const raw = match[0];
    const name = raw.slice(1);
    let kind: MarkKind = "command";
    if (name === "begin" || name === "end") {
      kind = "environment";
    } else if (STRUCTURE_COMMANDS.has(name)) {
      kind = "structure";
    }
    spans.push({
      from: base + match.index,
      to: base + match.index + raw.length,
      kind,
    });
  }
}

function addEnvNameMatches(spans: Span[], text: string, base: number) {
  ENV_NAME_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = ENV_NAME_RE.exec(text)) !== null) {
    const braceStart = match.index + match[0].indexOf("{");
    const nameStart = braceStart + 1;
    const nameEnd = match.index + match[0].length - 1;
    spans.push({
      from: base + nameStart,
      to: base + nameEnd,
      kind: "envName",
    });
  }
}

function addTextStringMatches(spans: Span[], text: string, base: number) {
  const re = TEXT_STRING_RE;
  re.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = re.exec(text)) !== null) {
    const content = match[1];
    if (!content) continue;
    const openBrace = match[0].indexOf("{");
    const from = base + match.index + openBrace + 1;
    spans.push({ from, to: from + content.length, kind: "string" });
  }
}

function resolveSpans(spans: Span[]): Span[] {
  spans.sort((a, b) => a.from - b.from || b.to - a.to - (a.to - a.from));
  const result: Span[] = [];
  for (const span of spans) {
    const conflictIdx = result.findIndex(
      (r) => span.from < r.to && span.to > r.from,
    );
    if (conflictIdx === -1) {
      result.push(span);
      continue;
    }
    const conflict = result[conflictIdx];
    if (PRIORITY[span.kind] > PRIORITY[conflict.kind]) {
      result[conflictIdx] = span;
    }
  }
  return result.sort((a, b) => a.from - b.from);
}

function lineSpans(line: string, base: number, dollars: readonly Span[]): Span[] {
  const spans: Span[] = [...dollars];
  const commentIdx = findCommentStart(line);
  const active = commentIdx === -1 ? line : line.slice(0, commentIdx);

  if (commentIdx !== -1) {
    spans.push({
      from: base + commentIdx,
      to: base + line.length,
      kind: "comment",
    });
  }

  addCommandMatches(spans, active, base);
  addEnvNameMatches(spans, active, base);
  addTextStringMatches(spans, active, base);
  addMatches(spans, active, base, MATH_DELIM_RE, "mathDelim");
  addMatches(spans, active, base, SPECIAL_CHAR_RE, "specialChar");
  addMatches(spans, active, base, ESCAPE_RE, "escape");
  addMatches(spans, active, base, ALIGN_RE, "align");
  addMatches(spans, active, base, OPERATOR_RE, "operator");
  addMatches(spans, active, base, BRACKET_RE, "bracket");
  addMatches(spans, active, base, NUMBER_RE, "number");
  return resolveSpans(spans);
}

/** The dollars that are maths, by the same rules as the preview. */
export function dollarDelims(text: string): Span[] {
  const spans: Span[] = [];
  for (const seg of parseDraft(text)) {
    if (seg.type !== "math" || !seg.dollar) continue;
    spans.push({ from: seg.from, to: seg.bodyFrom, kind: "mathDelim" });
    if (!seg.open) spans.push({ from: seg.bodyTo, to: seg.to, kind: "mathDelim" });
  }
  return spans;
}

/** Only the lines on screen: cost stays flat however long the note gets. */
function buildHighlightDecorations(view: EditorView): DecorationSet {
  const builder = new RangeSetBuilder<Decoration>();
  const { doc } = view.state;
  let nextLine = 1;
  // Read the whole note only if a dollar is on screen.
  const dollars = view.visibleRanges.some(({ from, to }) =>
    doc.sliceString(from, to).includes("$"),
  )
    ? dollarDelims(textOf(view))
    : [];
  let d = 0;

  for (const range of view.visibleRanges) {
    const last = doc.lineAt(range.to).number;
    // Two visible ranges can share a line when a widget hides its middle.
    let n = Math.max(nextLine, doc.lineAt(range.from).number);
    for (; n <= last; n += 1) {
      const line = doc.line(n);
      if (HEADING_RE.test(line.text)) {
        builder.add(line.from, line.from, HEADING_LINE);
      }
      while (d < dollars.length && dollars[d]!.from < line.from) d += 1;
      const start = d;
      while (d < dollars.length && dollars[d]!.from < line.to) d += 1;
      let lastTo = line.from;
      for (const span of lineSpans(line.text, line.from, dollars.slice(start, d))) {
        if (span.from >= span.to || span.from < lastTo) continue;
        builder.add(
          span.from,
          span.to,
          Decoration.mark({ class: MARK_CLASS[span.kind] }),
        );
        lastTo = span.to;
      }
    }
    nextLine = Math.max(nextLine, last + 1);
  }

  return builder.finish();
}

const latexHighlightPlugin = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;

    constructor(view: EditorView) {
      this.decorations = buildHighlightDecorations(view);
    }

    update(update: ViewUpdate) {
      if (update.docChanged || update.viewportChanged) {
        this.decorations = buildHighlightDecorations(update.view);
      }
    }
  },
  { decorations: (v) => v.decorations },
);

export const latexHighlightExtension = [latexHighlightPlugin];
