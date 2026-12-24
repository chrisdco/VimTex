import {
  MAX_SKETCHES,
  cleanStrokes,
  sketchIdOf,
  sketchIdsIn,
  sketchLine,
  type SketchReader,
  type Stroke,
} from "./sketch.ts";

/**
 * Strokes that travel with copied text. They sit on the clipboard beside the
 * plain text, under a type of our own that other apps ignore. Any page can
 * write that type, so what comes back is checked like a stranger's strokes.
 */
export const SKETCH_MIME = "application/x-vimtex-sketches+json";

/** Twenty full sketches come to well under this. */
const MAX_CLIP_CHARS = 2_000_000;

export type SketchClip = {
  /** Copied with nothing selected: the whole line, pasted above the caret's. */
  line: boolean;
  strokes: Map<string, Stroke[]>;
};

/** What to put beside `text`, or null when it mentions no drawn sketch. */
export function sketchClipFor(
  text: string,
  read: SketchReader,
  line = false,
): string | null {
  const drawn = sketchIdsIn(text)
    .slice(0, MAX_SKETCHES)
    .map((id) => [id, cleanStrokes(read(id))] as const)
    .filter(([, strokes]) => strokes.length);
  return drawn.length
    ? JSON.stringify({ line, sketches: Object.fromEntries(drawn) })
    : null;
}

export function readSketchClip(data: string): SketchClip {
  const clip: SketchClip = { line: false, strokes: new Map() };
  if (!data || data.length > MAX_CLIP_CHARS) return clip;
  try {
    const value = JSON.parse(data) as { line?: unknown; sketches?: unknown } | null;
    clip.line = value?.line === true;
    const sketches = value?.sketches;
    if (typeof sketches !== "object" || sketches === null) return clip;
    for (const [id, strokes] of Object.entries(sketches).slice(0, MAX_SKETCHES)) {
      if (!sketchIdOf(sketchLine(id)) || !Array.isArray(strokes)) continue;
      const clean = cleanStrokes(strokes);
      if (clean.length) clip.strokes.set(id, clean);
    }
  } catch {
    /* Not ours: paste the text alone. */
  }
  return clip;
}

export type SketchPaste = {
  text: string;
  /** Strokes to add, by the ID they have in `text`. */
  add: Map<string, Stroke[]>;
  /** Sketches left without their drawing: the note has too many. */
  dropped: number;
};

const same = (a: readonly Stroke[], b: readonly Stroke[]) =>
  JSON.stringify(a.map(({ c, p }) => [c, p])) === JSON.stringify(b.map(({ c, p }) => [c, p]));

/**
 * How `text` goes into `note` (without what the paste replaces). A sketch the
 * note already shows becomes a copy with its own ID, so each can be drawn on.
 * One it does not show keeps its ID, unless other strokes are kept under it.
 */
export function planSketchPaste(
  text: string,
  note: string,
  copied: ReadonlyMap<string, Stroke[]>,
  read: SketchReader,
  newId: () => string,
): SketchPaste {
  const inNote = new Set(sketchIdsIn(note));
  const add: SketchPaste["add"] = new Map();
  const names = new Map<string, string>();
  let room = MAX_SKETCHES - inNote.size;
  let dropped = 0;
  for (const id of sketchIdsIn(text)) {
    const kept = cleanStrokes(read(id));
    const strokes = copied.get(id) ?? kept;
    if (room <= 0) {
      // A second line for the same sketch is still allowed, and shows it.
      if (!inNote.has(id) && strokes.length) dropped += 1;
      continue;
    }
    room -= 1;
    const clash = inNote.has(id) || (kept.length > 0 && !same(kept, strokes));
    if (clash) names.set(id, newId());
    if (strokes.length && (clash || !kept.length)) add.set(names.get(id) ?? id, strokes);
  }
  const renamed = names.size
    ? text
        .split("\n")
        .map((line) => {
          const name = names.get(sketchIdOf(line) ?? "");
          return name ? sketchLine(name) : line;
        })
        .join("\n")
    : text;
  return { text: renamed, add, dropped };
}
