/** Shapes and limits of the team library, shared by server and browser. */
import type { Macro } from "../macros.ts";

export const LIBRARY_LIMITS = {
  note: 200,
  templates: 100,
  templateTitle: 60,
  templateText: 30_000,
  /** Earlier versions can be seen and brought back for this long. */
  versionDays: 365,
  versionsListed: 50,
} as const;

export type LibraryMacro = Macro & {
  note: string;
  /** The library version in which it last changed. */
  version: number;
  changedBy: string;
  changedAt: number;
};

export type MacroLibrary = { version: number; macros: LibraryMacro[] };

/** A macro as it was in some version, or null when it was not in the library. */
type MacroState = (Macro & { note: string }) | null;

export type MacroVersion = {
  version: number;
  at: number;
  by: string;
  changes: { name: string; before: MacroState; after: MacroState }[];
};

export type TeamTemplate = {
  id: string;
  title: string;
  note: string;
  createdBy: string;
  changedBy: string;
  changedAt: number;
};
