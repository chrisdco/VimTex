/**
 * The macros every equation on this page may use. Empty unless a team room
 * fills it or the note carries its own definitions. The preview, the editor,
 * completion and exports all read it here, and nowhere else.
 *
 * One page shows one note, so this is one value. Only the browser sets it.
 */
import {
  definitionOf,
  expandMacros,
  macroSet,
  macrosInNote,
  macrosUsed,
  namesDefinedIn,
  sameMacro,
  type Macro,
  type MacroSet,
} from "./macros.ts";

let team: MacroSet = new Map();
let note: MacroSet = new Map();
/** Definitions in the note win: they are what its author saw. */
let merged: MacroSet = new Map();
const listeners = new Set<() => void>();

const print = (set: MacroSet) => [...set.values()].map(definitionOf).join("\n");

function update(nextTeam: MacroSet, nextNote: MacroSet): void {
  if (print(nextTeam) === print(team) && print(nextNote) === print(note)) return;
  team = nextTeam;
  note = nextNote;
  merged = new Map([...team, ...note]);
  for (const listener of [...listeners]) listener();
}

/** A new object after every change, so it also works as a version. */
export const sharedMacros = (): MacroSet => merged;

export function setTeamMacros(macros: readonly Macro[]): void {
  update(macroSet(macros), note);
}

export function readNoteMacros(text: string): void {
  update(team, macroSet(macrosInNote(text)));
}

export function subscribeSharedMacros(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/**
 * An equation with the shared macros written out, for code that reads the TeX
 * itself (graphs, played steps). As written when that would get too long.
 */
export function withSharedMacros(tex: string): string {
  if (macrosUsed([tex], merged).length === 0) return tex;
  const own = namesDefinedIn(tex);
  const known = new Map([...merged].filter(([name]) => !own.has(name)));
  return expandMacros(tex, known) ?? tex;
}

export type NoteMacrosPlan = {
  /** Team macros the note uses but doesn't carry, or carries in an older form. */
  names: string[];
  update: boolean;
  /** What the note should carry afterwards. */
  macros: Macro[];
};

/**
 * What to write into the note so that it reads the same without the team.
 * Missing ones first; older ones are a separate step, because they change
 * what the note shows.
 */
export function planNoteMacros(equations: () => string[]): NoteMacrosPlan | null {
  if (team.size === 0) return null;
  const missing = macrosUsed(equations(), merged).filter((m) => !note.has(m.name));
  const older = [...note.values()].filter((m) => team.has(m.name) && !sameMacro(m, team.get(m.name)));
  const changed = missing.length > 0 ? missing : older.map((m) => team.get(m.name)!);
  if (changed.length === 0) return null;
  const macros = new Map([...note, ...macroSet(changed)]);
  return {
    names: changed.map((m) => m.name),
    update: missing.length === 0,
    macros: [...macros.values()],
  };
}
