/**
 * Small pen sketches inside a note. The note holds one line, `[sketch:ID]`;
 * the strokes live beside the text in the same shared document. Strokes come
 * from other people, so everything here checks them before drawing.
 */

export const SKETCH_WIDTH = 800;
export const SKETCH_HEIGHT = 450;
export const MAX_SKETCHES = 20;
export const MAX_STROKES = 200;
export const MAX_STROKE_POINTS = 300;
export const MAX_SKETCH_POINTS = 6_000;

export const SKETCH_COLOURS = [
  { name: "Ink", stroke: "currentColor" },
  { name: "Red", stroke: "#e5484d" },
  { name: "Blue", stroke: "#3b82f6" },
] as const;
/** `currentColor` means nothing in a file, so exports name the ink. */
const FILE_INK = "#1f2937";

/** `c` picks a colour; `p` is x, y, x, y … in whole sketch units. */
export type Stroke = { c: number; p: number[] };

const LINE = /^\[sketch:([a-z0-9]{4,16})\][ \t]*$/;

export function sketchIdOf(line: string): string | null {
  return LINE.exec(line)?.[1] ?? null;
}

export function sketchLine(id: string): string {
  return `[sketch:${id}]`;
}

export function sketchIdsIn(note: string): string[] {
  const ids = new Set<string>();
  for (const line of note.split("\n")) {
    const id = sketchIdOf(line);
    if (id) ids.add(id);
  }
  return [...ids];
}

export function newSketchId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  return Array.from(bytes, (b) => (b % 36).toString(36)).join("");
}

/** The stroke, copied, or null when any part of it is not what we draw. */
export function cleanStroke(value: unknown): Stroke | null {
  if (typeof value !== "object" || value === null) return null;
  const { c, p } = value as { c?: unknown; p?: unknown };
  if (typeof c !== "number" || !SKETCH_COLOURS[c]) return null;
  if (!Array.isArray(p) || p.length < 2 || p.length % 2 !== 0) return null;
  if (p.length > MAX_STROKE_POINTS * 2) return null;
  const ok = p.every(
    (n, i) =>
      Number.isInteger(n) && n >= 0 && n <= (i % 2 ? SKETCH_HEIGHT : SKETCH_WIDTH),
  );
  return ok ? { c, p: [...(p as number[])] } : null;
}

/** Good strokes only, cut off at the limits however many were sent. */
export function cleanStrokes(values: readonly unknown[]): Stroke[] {
  const out: Stroke[] = [];
  let points = 0;
  for (const value of values.slice(0, MAX_STROKES)) {
    const stroke = cleanStroke(value);
    if (!stroke) continue;
    points += stroke.p.length / 2;
    if (points > MAX_SKETCH_POINTS) break;
    out.push(stroke);
  }
  return out;
}

/** Distance from point `i` to the segment `a`–`b` (indexes into `p`). */
function distance(x: number, y: number, p: readonly number[], a: number, b: number) {
  const ax = p[a * 2]!;
  const ay = p[a * 2 + 1]!;
  const dx = p[b * 2]! - ax;
  const dy = p[b * 2 + 1]! - ay;
  const length = dx * dx + dy * dy;
  const t = length
    ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / length))
    : 0;
  return Math.hypot(x - ax - t * dx, y - ay - t * dy);
}

function simplify(p: readonly number[], tolerance: number): number[] {
  const last = p.length / 2 - 1;
  const keep = new Set([0, last]);
  const todo: Array<[number, number]> = [[0, last]];
  for (let span = todo.pop(); span; span = todo.pop()) {
    const [a, b] = span;
    let far = -1;
    let most = tolerance;
    for (let i = a + 1; i < b; i += 1) {
      const d = distance(p[i * 2]!, p[i * 2 + 1]!, p, a, b);
      if (d > most) {
        most = d;
        far = i;
      }
    }
    if (far > 0) {
      keep.add(far);
      todo.push([a, far], [far, b]);
    }
  }
  return [...keep].sort((a, b) => a - b).flatMap((i) => [p[i * 2]!, p[i * 2 + 1]!]);
}

/** Whole numbers inside the sketch, with the points nobody would miss gone. */
export function thinPoints(raw: readonly number[]): number[] {
  const whole: number[] = [];
  for (let i = 0; i + 1 < raw.length; i += 2) {
    const x = Math.round(Math.max(0, Math.min(SKETCH_WIDTH, raw[i]!)));
    const y = Math.round(Math.max(0, Math.min(SKETCH_HEIGHT, raw[i + 1]!)));
    if (x !== whole.at(-2) || y !== whole.at(-1)) whole.push(x, y);
  }
  if (whole.length <= 4) return whole;
  let tolerance = 0.7;
  let out = simplify(whole, tolerance);
  while (out.length > MAX_STROKE_POINTS * 2) {
    tolerance *= 1.6;
    out = simplify(whole, tolerance);
  }
  return out;
}

/** Why another stroke will not fit, in words, or null when it will. */
export function strokeProblem(
  strokes: readonly Stroke[],
  next: Stroke,
): string | null {
  const points = strokes.reduce((sum, s) => sum + s.p.length / 2, 0);
  return strokes.length >= MAX_STROKES ||
    points + next.p.length / 2 > MAX_SKETCH_POINTS
    ? "This sketch is full. Erase something, or add another sketch."
    : null;
}

/** Is any part of the stroke within `reach` of the point? */
export function strokeHit(stroke: Stroke, x: number, y: number, reach: number) {
  const count = stroke.p.length / 2;
  for (let i = 0; i < count; i += 1) {
    if (distance(x, y, stroke.p, i, Math.min(i + 1, count - 1)) <= reach) return true;
  }
  return false;
}

/** SVG path data: curves through the middles, so a thinned line stays smooth. */
export function strokePath(p: readonly number[]): string {
  let d = `M${p[0]} ${p[1]}`;
  if (p.length === 2) return `${d}h0`;
  for (let i = 2; i + 3 < p.length; i += 2) {
    const mx = (p[i]! + p[i + 2]!) / 2;
    const my = (p[i + 1]! + p[i + 3]!) / 2;
    d += `Q${p[i]} ${p[i + 1]} ${mx} ${my}`;
  }
  return `${d}L${p.at(-2)} ${p.at(-1)}`;
}

/** Built only from checked numbers and our own colours. */
function pathsHtml(strokes: readonly Stroke[], ink: string): string {
  return strokes
    .map(({ c, p }) => {
      const stroke = c === 0 ? ink : SKETCH_COLOURS[c]!.stroke;
      return `<path d="${strokePath(p)}" stroke="${stroke}"/>`;
    })
    .join("");
}

const PEN = `fill="none" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"`;
const BOX = `viewBox="0 0 ${SKETCH_WIDTH} ${SKETCH_HEIGHT}"`;

/** The preview's block for a sketch line. `id` has passed `sketchIdOf`. */
export function sketchBlockHtml(
  id: string,
  values: readonly unknown[],
  canEdit: boolean,
): string {
  const strokes = cleanStrokes(values);
  const body = strokes.length
    ? `<svg ${BOX} ${PEN} role="img" aria-label="Sketch">${pathsHtml(strokes, "currentColor")}</svg>`
    : `<span class="vt-sketch-empty">Empty sketch</span>`;
  const edit = canEdit
    ? `<button type="button" class="vt-sketch-edit" data-sketch="${id}">Edit</button>`
    : "";
  return `<figure class="vt-sketch">${body}${edit}</figure>`;
}

export type SketchReader = (id: string) => readonly unknown[];

/** A picture other apps can show, on white so the ink is always visible. */
export function sketchDataImage(values: readonly unknown[]): string | null {
  const strokes = cleanStrokes(values);
  if (!strokes.length) return null;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" ${BOX} width="${SKETCH_WIDTH}" height="${SKETCH_HEIGHT}"><rect width="100%" height="100%" fill="#fff"/><g ${PEN}>${pathsHtml(strokes, FILE_INK)}</g></svg>`;
  return `data:image/svg+xml;base64,${btoa(svg)}`;
}

function mapSketchLines(note: string, draw: (id: string) => string): string {
  return note
    .split("\n")
    .map((line) => {
      const id = sketchIdOf(line);
      return id ? draw(id) : line;
    })
    .join("\n");
}

export function sketchesToMarkdown(note: string, read: SketchReader): string {
  return mapSketchLines(note, (id) => {
    const image = sketchDataImage(read(id));
    return image ? `![Sketch](${image})` : "<!-- Empty sketch -->";
  });
}

export function sketchesToTex(note: string): string {
  return mapSketchLines(note, (id) => `% A sketch was here in VimTex (${id}).`);
}
