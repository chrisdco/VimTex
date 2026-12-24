/** Moving between the cells of a matrix, `aligned` or `cases`. */

const CELL_ENV =
  /^(?:[pbvVB]?matrix|smallmatrix|aligned|alignedat|align|alignat|cases|rcases|dcases|array|split|gathered|eqnarray)\*?$/;
/** Far enough back for any real table; keeps Tab cheap in a long note. */
const LOOK = 6_000;

export type CellMove = { from: number; to: number; insert: string; caret: number };

type Body = { from: number; to: number };

/** The body of the innermost cell environment around `head`, up to its `\end`. */
function bodyAround(doc: string, head: number): Body | null {
  const start = Math.max(0, head - LOOK);
  const stack: Array<{ name: string; from: number }> = [];
  const tags = /\\(begin|end)\{([a-zA-Z]+\*?)\}(?:\{[^{}\n]*\}|\[[^\]\n]*\])*|\\\]|\\[\\$]|\$\$/g;
  tags.lastIndex = start;
  let found: { name: string; from: number } | null = null;
  let depth = 0;
  for (let m = tags.exec(doc); m && m.index < head + LOOK; m = tags.exec(doc)) {
    if (m[0] === "\\\\" || m[0] === "\\$") continue;
    if (m.index >= head && !found) {
      found = stack.at(-1) ?? null;
      if (!found || !CELL_ENV.test(found.name)) return null;
    }
    // The equation ended without its \end: work up to here.
    if (m[0] === "\\]" || m[0] === "$$") {
      if (found) return { from: found.from, to: m.index };
      stack.length = 0;
      continue;
    }
    if (!found) {
      const end = m.index + m[0].length;
      if (end > head) return null;
      if (m[1] === "begin") stack.push({ name: m[2]!, from: end });
      else if (stack.at(-1)?.name === m[2]) stack.pop();
    } else if (m[1] === "begin") depth += 1;
    else if (depth > 0) depth -= 1;
    else return { from: found.from, to: m.index };
  }
  const open = found ?? stack.at(-1);
  if (!open || !CELL_ENV.test(open.name)) return null;
  // No \end yet: the table reaches to where its paragraph stops.
  const gap = doc.slice(head).search(/\n[ \t]*(?:\n|$)/);
  return { from: open.from, to: gap === -1 ? doc.length : head + gap };
}

type Cell = { from: number; to: number; row: number };

function cellsOf(doc: string, body: Body): Cell[] {
  const cells: Cell[] = [];
  let from = body.from;
  let row = 0;
  let nested = 0;
  let braces = 0;
  let i = body.from;
  while (i < body.to) {
    const ch = doc[i];
    if (ch === "\\") {
      const tag = doc.slice(i, i + 8).match(/^\\(begin|end)\{/);
      if (tag) nested += tag[1] === "begin" ? 1 : -1;
      else if (doc[i + 1] === "\\" && nested === 0 && braces <= 0) {
        cells.push({ from, to: i, row });
        row += 1;
        const gap = doc.slice(i + 2, i + 20).match(/^\*?\[[^\]\n]*\]/);
        from = i + 2 + (gap ? gap[0].length : 0);
        i = from;
        continue;
      }
      i += 2;
      continue;
    }
    if (ch === "{") braces += 1;
    else if (ch === "}") braces -= 1;
    else if (ch === "&" && nested === 0 && braces <= 0) {
      cells.push({ from, to: i, row });
      from = i + 1;
    }
    i += 1;
  }
  cells.push({ from, to: body.to, row });
  return cells;
}

/** Just after what is written in a cell, or where writing in it starts. */
function endOfCell(doc: string, cell: Cell): number {
  const text = doc.slice(cell.from, cell.to);
  const written = text.trimEnd().length;
  if (written > 0) return cell.from + written;
  const blank = text.match(/^(?:[ \t]*\n)?[ \t]*/)![0];
  // Keep the space before `&` or `\\` out of the way: `& | \\`.
  const inLine = !blank.includes("\n") && blank.length > 1;
  return cell.from + (inLine ? 1 : blank.length);
}

/**
 * Tab: the next cell, adding `&` while the row is short and a new row once it
 * is full. Shift-Tab: the cell before. Null outside such an environment.
 */
export function cellMove(
  doc: string,
  head: number,
  direction: 1 | -1,
): CellMove | null {
  const body = bodyAround(doc, head);
  if (!body) return null;
  const cells = cellsOf(doc, body);
  let index = cells.findIndex((cell) => head <= cell.to);
  if (index === -1) index = cells.length - 1;
  const go = (caret: number): CellMove => ({ from: caret, to: caret, insert: "", caret });

  if (direction === -1) {
    const cell = cells[index - 1];
    return go(cell ? endOfCell(doc, cell) : head);
  }

  const here = cells[index]!;
  const next = cells[index + 1];
  const blank = (cell: Cell) => doc.slice(cell.from, cell.to).trim() === "";
  if (next && next.row === here.row) return go(endOfCell(doc, next));

  const widths = new Map<number, number>();
  for (const cell of cells) widths.set(cell.row, (widths.get(cell.row) ?? 0) + 1);
  const width = widths.get(here.row)!;
  const others = [...widths].filter(([row]) => row !== here.row);
  const full = others.length > 0 && width >= Math.max(...others.map(([, n]) => n));
  const at = Math.max(head, endOfCell(doc, here));
  if (!full) {
    const space = /\s/.test(doc[at - 1] ?? " ") ? "" : " ";
    const insert = `${space}& `;
    return { from: at, to: at, insert, caret: at + insert.length };
  }
  // A last row holding nothing is the place to go to, not a row to add after.
  if (next && !(blank(next) && next.row < here.row)) return go(endOfCell(doc, next));
  const lineFrom = doc.lastIndexOf("\n", at - 1) + 1;
  const indent = doc.slice(lineFrom).match(/^[ \t]*/)![0];
  const insert = ` \\\\\n${indent}`;
  return { from: at, to: at, insert, caret: at + insert.length };
}
