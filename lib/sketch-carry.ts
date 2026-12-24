import type * as Y from "yjs";
import {
  MAX_SKETCHES,
  MAX_STROKES,
  cleanStroke,
  sketchIdsIn,
  strokeProblem,
  type Stroke,
} from "./sketch.ts";

/** The shared map every stroke lives in, under `ID/time+random`. */
export const SKETCH_MAP = "sketches";
const KEY = /^([a-z0-9]{4,16})\/[a-z0-9]{1,40}$/;

/** Checked strokes of the sketches `note` mentions, by ID, within the limits. */
function mentionedStrokes(doc: Y.Doc, note: string): Map<string, Map<string, Stroke>> {
  const map = doc.getMap(SKETCH_MAP);
  const wanted = new Set(sketchIdsIn(note).slice(0, MAX_SKETCHES));
  const found = new Map<string, Map<string, Stroke>>();
  if (!wanted.size) return found;
  for (const key of [...map.keys()].sort()) {
    const id = KEY.exec(key)?.[1];
    if (!id || !wanted.has(id)) continue;
    const kept = found.get(id) ?? new Map<string, Stroke>();
    if (kept.size >= MAX_STROKES) continue;
    const stroke = cleanStroke(map.get(key));
    if (!stroke || strokeProblem([...kept.values()], stroke)) continue;
    found.set(id, kept.set(key, stroke));
  }
  return found;
}

/** The drawings a note shows, by ID, for reading it outside the room. */
export function sketchesOf(doc: Y.Doc, note: string): Record<string, Stroke[]> {
  const found = [...mentionedStrokes(doc, note)];
  return Object.fromEntries(found.map(([id, strokes]) => [id, [...strokes.values()]]));
}

/**
 * Make the sketches `note` mentions look in `to` as they do in `from`. A sketch
 * `from` has no strokes for is left alone: versions saved before drawings were
 * kept have none, and must not wipe what is there now.
 */
export function carrySketches(from: Y.Doc, to: Y.Doc, note: string): void {
  const found = mentionedStrokes(from, note);
  if (!found.size) return;
  const map = to.getMap(SKETCH_MAP);
  to.transact(() => {
    for (const key of [...map.keys()]) {
      const strokes = found.get(key.slice(0, key.indexOf("/")));
      if (strokes && !strokes.has(key)) map.delete(key);
    }
    for (const strokes of found.values()) {
      for (const [key, stroke] of strokes) {
        if (JSON.stringify(map.get(key)) !== JSON.stringify(stroke)) map.set(key, stroke);
      }
    }
  }, "snapshot-restore");
}
