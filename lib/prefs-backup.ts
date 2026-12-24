/**
 * Save, load and reset the choices made in Preferences.
 *
 * Only the keys listed here are ever read or written. Room keys, AI provider
 * keys, notes, templates and the display name are not settings and stay out.
 */

import {
  normalizeCustomSlashId,
  isKnownSlashCommandId,
  type CustomSlashCommand,
} from "./slash-commands.ts";

const APPLY_MODE_KEY = "vimtex:aiApplyMode";
const SNAPSHOT_KEY = "vimtex:aiSnapshotOnAccept";
const CUSTOM_COMMANDS_KEY = "vimtex:aiChromeSlashCustom";
export const MAX_PREFS_FILE_BYTES = 200_000;
const MAX_CUSTOM_COMMANDS = 50;

const oneOf =
  (...allowed: string[]) =>
  (raw: string) =>
    allowed.includes(raw);
const flag = oneOf("0", "1");

function parseCustomCommands(raw: string): CustomSlashCommand[] | null {
  try {
    const list: unknown = JSON.parse(raw);
    if (!Array.isArray(list) || list.length > MAX_CUSTOM_COMMANDS) return null;
    const ok = list.every((item) => {
      if (!item || typeof item !== "object") return false;
      const { id, title, hint, instruction, ...rest } = item;
      return (
        Object.keys(rest).length === 0 &&
        typeof id === "string" &&
        normalizeCustomSlashId(id) === id &&
        typeof title === "string" &&
        title.length <= 200 &&
        typeof hint === "string" &&
        hint.length <= 200 &&
        typeof instruction === "string" &&
        instruction.trim().length > 0 &&
        instruction.length <= 10_000
      );
    });
    return ok ? (list as CustomSlashCommand[]) : null;
  } catch {
    return null;
  }
}

function isCommandIdList(raw: string): boolean {
  try {
    const list: unknown = JSON.parse(raw);
    return (
      Array.isArray(list) &&
      list.length <= 100 &&
      list.every((id) => typeof id === "string" && isKnownSlashCommandId(id))
    );
  } catch {
    return false;
  }
}

/** Every setting, with a check on its stored form. */
const SETTINGS: Record<string, (raw: string) => boolean> = {
  "vimtex:editorMode": oneOf("vim", "standard"),
  "vimtex:relativeLineNumbers": flag,
  "vimtex:uiVariant": oneOf("studio", "forge"),
  "vimtex:viewMode": oneOf("realtime", "split"),
  "vimtex:studioExperience": oneOf("enhanced", "basic"),
  "vimtex:studioColorTheme": oneOf(
    "studio",
    "cobalt",
    "rose",
    "grove",
    "ocean",
    "ember",
    "iris",
  ),
  "vimtex:studioAppearance": oneOf("light", "dark"),
  "vimtex:historyCheckpointMode": oneOf("automatic", "manual"),
  "vimtex:historyIdleAutosnap": flag,
  "vimtex:historyIntervalAutosnap": flag,
  "vimtex:historyIntervalMinutes": oneOf("5", "10", "15"),
  [APPLY_MODE_KEY]: oneOf("confirm", "auto"),
  "vimtex:aiShowInPreview": flag,
  [SNAPSHOT_KEY]: flag,
  "vimtex:aiChromeSlash": flag,
  "vimtex:aiChromeDocPills": flag,
  "vimtex:aiChromeGhost": flag,
  "vimtex:aiChromeSlashStyle": oneOf("gradient", "simple"),
  "vimtex:aiChromeSlashEnabled": isCommandIdList,
  [CUSTOM_COMMANDS_KEY]: (raw) => parseCustomCommands(raw) != null,
};

export type PrefsStorage = Pick<
  Storage,
  "getItem" | "setItem" | "removeItem"
>;
export type PrefValues = Record<string, string>;

/** Settings changed from their default. Damaged values are left out. */
export function readPrefs(storage: PrefsStorage): PrefValues {
  const values: PrefValues = {};
  for (const [key, valid] of Object.entries(SETTINGS)) {
    const raw = storage.getItem(key);
    if (raw != null && valid(raw)) values[key] = raw;
  }
  return values;
}

export function buildPrefsFile(storage: PrefsStorage, now: number): string {
  return JSON.stringify(
    {
      format: "vimtex-preferences",
      version: 1,
      exportedAt: now,
      values: readPrefs(storage),
    },
    null,
    2,
  );
}

export function parsePrefsFile(
  text: string,
): { ok: true; values: PrefValues } | { ok: false; error: string } {
  const fail = (error: string) => ({ ok: false as const, error });
  if (text.length > MAX_PREFS_FILE_BYTES) return fail("This file is too large.");
  let data: Record<string, unknown> | null;
  try {
    data = JSON.parse(text);
  } catch {
    data = null;
  }
  if (!data || data.format !== "vimtex-preferences") {
    return fail("This is not a VimTex settings file.");
  }
  if (data.version !== 1) {
    return fail("This file was made by a different version of VimTex.");
  }
  const { values } = data;
  if (!values || typeof values !== "object" || Array.isArray(values)) {
    return fail("This file has no settings in it.");
  }
  for (const [key, raw] of Object.entries(values)) {
    if (!Object.hasOwn(SETTINGS, key)) {
      return fail("This file has something in it that is not a setting.");
    }
    if (typeof raw !== "string" || !SETTINGS[key]!(raw)) {
      return fail("This file has a setting that is not valid.");
    }
  }
  return { ok: true, values: values as PrefValues };
}

function customCommands(raw: string | null | undefined): CustomSlashCommand[] {
  return parseCustomCommands(raw ?? "") ?? [];
}

function newCommands(storage: PrefsStorage, values: PrefValues) {
  const mine = customCommands(storage.getItem(CUSTOM_COMMANDS_KEY));
  const ids = new Set(mine.map((command) => command.id));
  return {
    mine,
    added: customCommands(values[CUSTOM_COMMANDS_KEY]).filter(
      (command) => !ids.has(command.id),
    ),
  };
}

/** What a person should see before saying yes to a file. */
export function reviewPrefs(
  storage: PrefsStorage,
  values: PrefValues,
): {
  added: CustomSlashCommand[];
  autoApplyLeftOut: boolean;
  snapshotTurnsOff: boolean;
} {
  return {
    added: newCommands(storage, values).added,
    autoApplyLeftOut:
      values[APPLY_MODE_KEY] === "auto" &&
      storage.getItem(APPLY_MODE_KEY) !== "auto",
    // A safety net going away should never be a surprise.
    snapshotTurnsOff:
      storage.getItem(SNAPSHOT_KEY) === "1" && values[SNAPSHOT_KEY] !== "1",
  };
}

/**
 * Make this browser match the file. A setting the file leaves out was at its
 * default, so it goes back to it. Custom slash commands are added to the ones
 * here, never replaced. A file never turns on automatic AI edits: that is
 * only done by hand, in Preferences. Returns false, with nothing changed, if storage is full.
 */
export function applyPrefs(storage: PrefsStorage, values: PrefValues): boolean {
  const before = new Map(
    Object.keys(SETTINGS).map((key) => [key, storage.getItem(key)]),
  );
  const { mine, added } = newCommands(storage, values);
  const write = (entries: Iterable<[string, string | null | undefined]>) => {
    for (const [key, raw] of entries) {
      if (raw == null) storage.removeItem(key);
      else storage.setItem(key, raw);
    }
  };
  const next = Object.keys(SETTINGS)
    .filter((key) => key !== CUSTOM_COMMANDS_KEY)
    .map((key): [string, string | null | undefined] => [
      key,
      key === APPLY_MODE_KEY && values[key] === "auto"
        ? before.get(key)
        : values[key],
    ]);
  try {
    write(next);
    if (added.length > 0) {
      storage.setItem(CUSTOM_COMMANDS_KEY, JSON.stringify([...mine, ...added]));
    }
    return true;
  } catch {
    try {
      write(before);
    } catch {
      // The old values fitted before, so this is not expected.
    }
    return false;
  }
}

/** Back to defaults. Custom slash commands are the person's own work and stay. */
export function resetPrefs(storage: PrefsStorage): void {
  applyPrefs(storage, {});
}

/** True when every word of the search is somewhere in the setting's text. */
export function matchesSetting(query: string, ...text: string[]): boolean {
  const all = text.join(" ").toLowerCase();
  return query
    .toLowerCase()
    .split(/\s+/)
    .every((word) => all.includes(word));
}
