import * as Y from "yjs";
import {
  MAX_SKETCHES,
  cleanStroke,
  newSketchId,
  sketchIdsIn,
  sketchLine,
  strokeProblem,
  type Stroke,
} from "./sketch.ts";
import { parseDraft } from "./render-note.ts";
import { SKETCH_MAP } from "./sketch-carry.ts";

/**
 * The strokes of the open note. One shared map (`SKETCH_MAP`) holds every stroke under
 * `ID/time+random`, so two people starting the same sketch at once both keep
 * their strokes, and everybody sorts them the same way.
 */

/** Sketches kept after their line is deleted, so undo can bring them back. */
const MAX_KEPT = MAX_SKETCHES * 2;

export type KeyedStroke = Stroke & { key: string };

export class SketchStore {
  private readonly map: Y.Map<unknown>;
  private readonly origin = {};
  private sorted: Map<string, string[]> | null = null;

  private readonly doc: Y.Doc;
  private readonly text: Y.Text;
  readonly readOnly: boolean;

  constructor(doc: Y.Doc, text: Y.Text, readOnly: boolean) {
    this.doc = doc;
    this.text = text;
    this.readOnly = readOnly;
    this.map = doc.getMap(SKETCH_MAP);
    this.map.observe(this.onChange);
  }

  destroy(): void {
    this.map.unobserve(this.onChange);
    if (current === this) setSketchStore(null);
  }

  private readonly onChange = () => {
    this.sorted = null;
    if (current === this) emit();
  };

  private keys(): Map<string, string[]> {
    if (this.sorted) return this.sorted;
    const byId = new Map<string, string[]>();
    for (const key of [...this.map.keys()].sort()) {
      const id = key.slice(0, key.indexOf("/"));
      const list = byId.get(id);
      if (list) list.push(key);
      else byId.set(id, [key]);
    }
    return (this.sorted = byId);
  }

  read(id: string): unknown[] {
    return (this.keys().get(id) ?? []).map((key) => this.map.get(key));
  }

  strokes(id: string): KeyedStroke[] {
    return (this.keys().get(id) ?? []).flatMap((key) => {
      const stroke = cleanStroke(this.map.get(key));
      return stroke ? [{ ...stroke, key }] : [];
    });
  }

  /** Save a finished stroke. Returns what is wrong, or null. */
  add(id: string, stroke: Stroke): string | null {
    if (this.readOnly) return "You can look at this note, but not draw in it.";
    const clean = cleanStroke(stroke);
    if (!clean) return "That line could not be saved.";
    const problem = strokeProblem(this.strokes(id), clean);
    if (problem) return problem;
    const key = `${id}/${Date.now().toString(36)}${newSketchId()}`;
    this.doc.transact(() => this.map.set(key, clean), this.origin);
    return null;
  }

  /** Checked strokes for the sketches in `pasted`, in their own order. */
  addAll(sketches: ReadonlyMap<string, readonly Stroke[]>, pasted: string): void {
    if (this.readOnly || !sketches.size) return;
    const now = Date.now().toString(36);
    this.doc.transact(() => {
      const used = sketchIdsIn(`${this.text.toString()}\n${pasted}`);
      this.dropSpare(used, sketches.size);
      for (const [id, strokes] of sketches) {
        strokes.forEach((stroke, i) => {
          const place = i.toString(36).padStart(2, "0");
          this.map.set(`${id}/${now}${place}${newSketchId()}`, stroke);
        });
      }
    });
  }

  /** Make room for `more` sketches: oldest first, never one the note shows. */
  private dropSpare(used: readonly string[], more: number): void {
    const spare = [...this.keys()].filter(([kept]) => !used.includes(kept));
    const age = (keys: string[]) => keys[0]!.split("/")[1]!;
    spare.sort((a, b) => (age(a[1]) < age(b[1]) ? -1 : 1));
    const extra = this.keys().size + more - MAX_KEPT;
    for (const [, keys] of spare.slice(0, Math.max(0, extra))) {
      keys.forEach((key) => this.map.delete(key));
    }
  }

  erase(keys: readonly string[]): void {
    if (this.readOnly || !keys.length) return;
    this.doc.transact(() => keys.forEach((key) => this.map.delete(key)), this.origin);
  }

  /** Whether the note still has this sketch's line. */
  inNote(id: string): boolean {
    return sketchIdsIn(this.text.toString()).includes(id);
  }

  onNoteChange(run: () => void): () => void {
    this.text.observe(run);
    return () => this.text.unobserve(run);
  }

  /** Give a sketch whose line was deleted a new line, at the end of the note. */
  putBack(id: string): void {
    if (this.readOnly || this.inNote(id)) return;
    const note = this.text.toString();
    const before = note && !note.endsWith("\n") ? "\n" : "";
    this.text.insert(note.length, `${before}${sketchLine(id)}\n`);
  }

  /** Undo for this person's strokes only; everyone else's are left alone. */
  undoManager(): Y.UndoManager {
    return new Y.UndoManager(this.map, {
      trackedOrigins: new Set([this.origin]),
      captureTimeout: 0,
    });
  }

  /** Put a new sketch on its own line after the caret's line (or at the end). */
  insert(caret: number | null): { id: string } | { problem: string } {
    if (this.readOnly) {
      return { problem: "You can look at this note, but not change it." };
    }
    const note = this.text.toString();
    const used = sketchIdsIn(note);
    if (used.length >= MAX_SKETCHES) {
      return {
        problem: `A note can hold ${MAX_SKETCHES} sketches. Delete one to add another.`,
      };
    }
    const id = newSketchId();
    // Inside an equation the line would break it, so go below the equation.
    const inside = parseDraft(note).find(
      (seg) => seg.type === "math" && caret !== null && seg.from < caret && caret < seg.to,
    );
    const next = caret === null ? -1 : note.indexOf("\n", inside?.to ?? caret);
    const at = next < 0 ? note.length : next;
    const before = at > 0 && note[at - 1] !== "\n" ? "\n" : "";
    this.doc.transact(() => {
      this.text.insert(at, `${before}${sketchLine(id)}${next < 0 ? "\n" : ""}`);
      this.dropSpare(used, 1);
    });
    return { id };
  }
}

let current: SketchStore | null = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((run) => run());

/** The page shows one note at a time; this is where its sketches come from. */
export function setSketchStore(store: SketchStore | null): void {
  current = store;
  emit();
}
export const sketchStore = (): SketchStore | null => current;
export const readSketch = (id: string): readonly unknown[] => current?.read(id) ?? [];
export const canEditSketches = (): boolean => current !== null && !current.readOnly;
export function subscribeSketches(run: () => void): () => void {
  listeners.add(run);
  return () => void listeners.delete(run);
}

const OPEN_EVENT = "vimtex:sketch";
export type SketchRequest = { id: string | null };

/** Open a sketch, or add a new one when there is no ID. */
export function openSketch(id: string | null): void {
  window.dispatchEvent(new CustomEvent<SketchRequest>(OPEN_EVENT, { detail: { id } }));
}
export function onOpenSketch(run: (request: SketchRequest) => void): () => void {
  const listen = (event: Event) => run((event as CustomEvent<SketchRequest>).detail);
  window.addEventListener(OPEN_EVENT, listen);
  return () => window.removeEventListener(OPEN_EVENT, listen);
}
