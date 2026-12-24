# VimTex Document Format (v1)

> Canonical format for the note buffer. Spec for issue #13 — "Define canonical
> Markdown+TeX document format". Implemented by `lib/render-note.ts`, seeded by
> `lib/starter-content.ts` / `lib/templates.ts`, exported by `lib/export.ts`.

## 1. Model

A VimTex note is a single **UTF-8 plain-text buffer** with `LF` line endings. It
is the single source of truth: the preview is a *projection* of it. **Copy
VimTex source** is the lossless path (clipboard, buffer verbatim). File exports
are *handoff* conversions for other apps — they are not a second source of
truth. The buffer is stored as a Yjs `Y.Text` shared string and edited
collaboratively.

The format is deliberately a **lightweight Markdown-flavored prose + TeX math**
hybrid. The two non-negotiable rules:

1. Math is **KaTeX-friendly TeX written directly**. `\( \)` / `\[ \]` are the
   note's own delimiters; typed `$x$` / `$$x$$` mean the same (§3.1).
2. The buffer is plain text; anything that looks like markup a user did not
   intend is still displayed (never silently dropped from the source).

## 2. Document structure

- **Encoding / line endings:** UTF-8, `LF`. (CRLF input is normalized.)
- **Paragraphs:** blank lines separate paragraphs; a single newline is a soft
  line break.
- **`%` comments:** `%` starts a comment running to the end of its line.
  Comments are **stripped from the rendered preview** but **preserved in the
  source, Copy, and file exports**. To write a literal `%`, escape it as `\%`.
- **Title metadata:** an optional `\title{...}` on its own line declares the note
  title (first occurrence wins). It is read for tab labels and derived document
  titles; TeX markup inside the braces is stripped for display. When absent, the
  first non-empty line is used as a fallback title.
- **Headings:** `#` … `######` plus a space, or `\section{}` / `\subsection{}` /
  `\subsubsection{}` on their own line, render as headings in the preview and PDF,
  appear in the outline, and are bold in the editor. `#word` without a space is
  literal text.
- **Bold, italic and simple lists:** §2.1 and §2.2. Other Markdown (links, tables,
  quotes, `_underscores_`) is not rendered.

### 2.1 Bold and italic

| Form | Bold | Italic | Both |
|------|------|--------|------|
| Stars | `**bold**` | `*italic*` | `***both***` |
| Commands | `\textbf{bold}` | `\emph{italic}`, `\textit{italic}` | nested |

People type stars without thinking, so a pair of them is a mark where it cannot be a
product (`lib/emphasis.ts`). Any other star is text and never an error.

- Stars open before a non-space, at the start of a word: not after a letter, a digit
  or a closing bracket (`a*b*c`, `f(x)*g*h`). They close after a non-space, at the end
  of a word. Chinese, Japanese, Korean and Thai need no space around them.
- One closes one and two close two. An opener with no closer is text.
- Both ends are on one line, with no display maths between. Inline maths inside is
  fine: `**Let \(x\) be**`.
- A single pair right after a digit, `=`, `+`, `/`, a closing brace or a lone letter,
  with no word in it, is a product: `2 *x* 3`. `in 2019 *Nature*` is italic.
- Maths, `` `code` ``, code fences, `%` comments and the arguments of other commands
  are never read for marks. Headings are.
- `\*` is a plain star.
- A command needs its closing brace on the same line and something inside;
  otherwise it shows as typed.

**What changes in old notes.** Only text with these marks looks different: paired
stars are drawn, `\*` shows as `*`, and `\textbf{}`, `\textit{}` and `\emph{}` outside
delimiters are prose instead of maths, so they use the text font, wrap, and may hold
maths. Undelimited maths (§3.2) stops at a mark, so in `**so x^2=4**` the stars are
no longer part of the equation. Inside `\( \)`, `\[ \]` and `$` nothing changes. The
text itself is never rewritten.

*Why stricter than Markdown?* CommonMark reads `a*b*c` as italic. In a maths note a
lost multiplication sign is worse than a star that shows.

*Why one line only?* A star typed at the top of a note must not restyle what someone
else is writing further down.

In Live view the marks are hidden except on a line with the caret.

### 2.2 Simple lists

A line that starts with `- ` or a number of up to three digits, a dot and a space
(`1. `) is a list item in the preview, the PDF and exports. Live view shows the source.

- A numbered list directly below a line of text must start with `1.`, so a sentence
  that wraps before `42. ` stays a sentence. The first number is kept.
- A line indented by two spaces or more carries the item above on. Lists have one
  level: an indented `- ` is such a line and keeps its dash.
- The marker is not part of undelimited maths: `1. x = 2` is item 1.

**What changes in old notes.** Lines that start this way are now drawn as a list.

## 3. Math

Math expressions are written directly in the buffer. KaTeX-compatible TeX is the
authoring subset; commands that KaTeX cannot render produce a non-destructive
inline error rather than failing the whole note.

### 3.1 Delimiters

| Form | Inline math | Display math |
|------|-------------|--------------|
| Explicit | `\( ... \)` | `\[ ... \]` |
| Bare (implicit) | see §3.2 | not promoted — use `\[ \]` |

| Dollars | `$...$` | `$$...$$` |

**Dollars.** People coming from Overleaf type `$x$` without thinking, so it is
maths where it cannot be money (`lib/dollar-math.ts`). Any other `$` is text and
never an error.

- `$` opens when a non-space follows it and no letter or digit comes before it
  (`US$5`, `5$`). It closes at the **very next** `$`, if a non-space comes before
  that one and no digit follows it. If that `$` cannot close it, the first is text.
- `$$` opens and closes display maths; spaces and line breaks inside are fine.
  `$$$` is text.
- Both ends are in one paragraph, with no heading, code or `\(` / `\[` between.
- Between the dollars there is an equation, not a sentence: two plain words in a
  row (`$x and the y$`), or an amount and a word (`$5 and x$`, `$20k for z$`),
  make it text. Words belong in `\text{}`; write `\sin`, not `sin`.
- `\$`, `%` comments, `` `code` ``, code fences, and dollars inside `\( \)`,
  `\[ \]` or a command's braces (`\text{if $x$}`) are never the note's delimiters.
  A code fence counts only once it is closed.
- Without its closer, `$...` is drawn only while it is clearly maths (a command,
  `^` or `_`) and only up to where the expression stops. An unfinished `$$` must
  start its line. Exports ignore both.

*Why read them in place, and not rewrite `$x$` to `\(x\)` as it is typed?*
Rewriting moves text under the caret, adds undo steps, breaks Vim's `.` and
macros, and two people typing in one equation would fight over it. Reading is
done in the one parser that everything else asks, so all views agree. Paste and
import still convert, since no one is typing there.

*Why stricter than Pandoc?* Pandoc reads `$5 and x$` as maths. In a live note
a lost price is worse than an equation that needs `\( \)`, which always works.

### 3.2 Bare-math auto-detection

To keep prose readable, math can be written without delimiters. The renderer
promotes a span to math only when it clearly is math:

- **TeX commands:** any `\command{...}` (and a TeX suffix) inside prose, e.g.
  `\frac{1}{2}`, `\sqrt{x^{2} + 1}`.
- **Superscript/subscript expressions:** `x^2`, `2^5`, `a_{i}`.
- **Arithmetic / decimal expressions:** `2+3`, `3.14`, `x = 2`.
- A span continues across spacing commands (`\,` `\;` `\:` `\!`) and differentials
  `dp` … `dz` (`dx`, `dt`), so `\int_0^1 x \, dx = 1` is one equation.

Plain prose numbers and single letters are **not** promoted (e.g. "chapter 42"
stays text). When a full line contains only bare math, it still renders inline —
use `\[ \]` to get display layout.

### 3.3 Escaping

Within prose, literal TeX specials must be escaped: `\%`, `\#`, `\&`, `\$`, `\_`,
`\{`, `\}`. A `$` needs it only where §3.1 would read maths, and a star (`\*`) only
where §2.1 would read a mark. Unescaped `%` is a comment (see §2). Escaped forms are preserved in
the source and render literally.

## 4. Rendering (preview)

- Text segments → paragraph `<p>` blocks; soft line breaks → `<br>`; heading lines →
  `<h1>`–`<h4>`. An edit replaces only the blocks that changed.
- Math segments → KaTeX; `display` math is a block, inline math is inline.
- `%` comments are stripped (not shown).
- `[sketch:ID]` alone on a line (ID: 4–16 of `a-z0-9`) → the pen sketch with that
  ID (`lib/sketch.ts`). The strokes are not in the text: they sit in the shared
  document's `sketches` map. Copy and cut also put the strokes on the clipboard
  under a type of our own (`lib/sketch-clipboard.ts`), so a paste into another room
  brings the drawing, and a paste beside the original makes a copy with its own ID.
  Text that comes without them, such as Vim's `"+y`, gives an "Empty sketch" in
  another room; Vim's own `yy` and `p` show the same sketch a second time. Forking a version carries the drawings. Limits: 20 sketches a note, 200 strokes and 6,000 points a sketch.
  A saved version keeps the strokes of the sketches it mentions, and restoring
  puts them back. A version without strokes for a sketch leaves it as it is.
- Invalid math renders the raw source with an inline error style — the user can
  always see and fix the TeX.
- The caret never loses its mapping: math under the cursor shows raw source for
  editing (Realtime / Live mode), and empty instructional delimiters (`\( \)`, `\[ \]`)
  are left as literal text so they don't confuse beginners.
- **Live / Realtime widgets:** single-line math is always eligible; multi-line
  `\[ ... \]` uses a block widget. Multi-line `\(...\)` is not widget-replaced
  (use Split preview, or keep display math on one line / with `\[ \]`).
  Studio Live is required for editor widgets; Split shows KaTeX in the preview pane.

## 5. Exports and imports

Authoring in the live buffer stays VimTex (`\( \)` / `\[ \]`). File import/export
rewrites delimiters for other apps. **Copy VimTex source** is the lossless path.

| Action | What you get |
|--------|----------------|
| **Copy VimTex source** | Clipboard = live buffer, unchanged |
| **Export as LaTeX** | Overleaf-ready `.tex`: `\documentclass{article}` + `fontenc` + `amsmath,amssymb` + `\begin{document}…\end{document}`. Skips the wrapper if `\begin{document}` is already present. Delimiters are `\( \)` / `\[ \]`; `$x$` becomes `\(x\)` and a price `\$5`. Bare math is wrapped. `#` headings become `\section*` / `\subsection*`, `**x**` becomes `\textbf{x}`, `*x*` becomes `\emph{x}`, and lists become `itemize` / `enumerate`. A note that has its own `\begin{document}` is not rewritten at all. |
| **Export as Markdown** | `.md` with `$` / `$$` instead of `\( \)` / `\[ \]` (Obsidian, GitHub, Jupyter). Bare math is **not** wrapped. A price becomes `\$5`, so it cannot pair with an equation's dollar. Stars and lists stay as typed; `\textbf{x}` and `\emph{x}` become stars where stars would read the same. |
| **Export as PDF** | Browser print of the **rendered** note (Save as PDF). Light paper; KaTeX as in preview. Not a LaTeX compiler. |
| **Sketches in exports** | Markdown embeds an SVG picture; LaTeX leaves a `%` comment line; PDF shows the drawing. |
| **Copy equation TeX / SVG / PNG** | Preview hover bar sits on the equation: TeX source, SVG, or PNG (black on white, KaTeX fonts embedded). |
| **Import `.tex` / `.md`** | UTF-8, strip BOM, CRLF → LF. Full LaTeX files import **only the document body**. `$` / `$$` math is converted to `\( \)` / `\[ \]` (toast: `converted $ math`): in `.md` by the rules of §3.1, in `.tex` every unescaped pair. Escaped `\$` is left alone. In `.tex`, stars that §2.1 would read become `\*`, commands stay, and plain `itemize` / `enumerate` lists become `- ` / `1. ` lines. |

The imported text replaces the current room buffer and syncs to peers.

## 6. Starter and templates

`lib/starter-content.ts` and `lib/templates.ts` seed new rooms. All seed content
must conform to this spec: plain-text prose, bare TeX and `\( \)`/`\[ \]`, no
`$`, optional `# ` headings, and `\title{...}` where a seeded
title is wanted. `lib/cm-latex-highlight.ts`, `lib/cm-latex-completion.ts`, and
the AI system prompt (`lib/ai-chat.ts`) share these conventions.

## 7. Alignment matrix

| Concern | Rule | Where |
|---------|------|-------|
| Source of truth | buffer verbatim | Yjs `Y.Text` |
| Inline math | `\( \)`, `$x$`, bare commands/expressions | `render-note.ts` |
| Display math | `\[ \]`, `$$x$$` | `render-note.ts` |
| `$` / `$$` | maths by the rules of §3.1, else literal; converted on paste, import and export | `lib/dollar-math.ts`, `lib/math-delimiters.ts` |
| Headings | `# …` or `\section{…}` on its own line | `render-note.ts`, `lib/tex-outline.ts` |
| Bold, italic | paired stars, `\textbf{}`, `\emph{}`, `\textit{}` by §2.1 | `lib/emphasis.ts`, `lib/cm-emphasis.ts` |
| Lists | `- ` and `1. ` at the start of a line | `lib/note-lists.ts` |
| `%` comments | stripped in preview, kept in source / Copy / file export | `render-note.ts` |
| Title | `\title{...}` then first line | `lib/document-title.ts` |
| Copy | lossless buffer | `lib/copy-note.ts` |
| `.tex` export | article wrapper; wrap bare math; `#` → `\section*` | `lib/export.ts` |
| `.md` export | `\( \)` / `\[ \]` → `$` / `$$` | `lib/export.ts` |
| PDF export | print rendered preview | `lib/export.ts` |
| Equation image | SVG / PNG from preview KaTeX | `lib/equation-image.ts` |
| Imports | UTF-8, LF, unwrap `\begin{document}`, `$` → `\( \)` | `lib/import-note.ts` |
