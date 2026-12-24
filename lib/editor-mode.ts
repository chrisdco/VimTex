export type EditorMode = "vim" | "standard";

const EDITOR_MODE_KEY = "vimtex:editorMode";
export const DEFAULT_EDITOR_MODE: EditorMode = "standard";

/** Left behind by anyone who has used VimTex before. */
const USED_BEFORE = ["vimtex:onboardingSeen", "vimtex:displayName"];

export function isEditorMode(value: unknown): value is EditorMode {
  return value === "vim" || value === "standard";
}

/**
 * New people get ordinary keys. Someone who was here while Vim was the default,
 * and never had to choose, keeps Vim. The answer is saved, so it can't change
 * once a new person has a name.
 */
export function loadEditorMode(): EditorMode {
  if (typeof window === "undefined") return DEFAULT_EDITOR_MODE;
  try {
    const raw = localStorage.getItem(EDITOR_MODE_KEY);
    if (isEditorMode(raw)) return raw;
    const usedBefore = USED_BEFORE.some((key) => localStorage.getItem(key) != null);
    const mode = usedBefore && !isTouchOnlyDevice() ? "vim" : DEFAULT_EDITOR_MODE;
    localStorage.setItem(EDITOR_MODE_KEY, mode);
    return mode;
  } catch {
    return DEFAULT_EDITOR_MODE;
  }
}

/** Phones have no Esc key, so Vim's NORMAL mode is a trap there. */
export function isTouchOnlyDevice(): boolean {
  try {
    return (
      window.matchMedia("(pointer: coarse)").matches &&
      !window.matchMedia("(any-pointer: fine)").matches
    );
  } catch {
    return false;
  }
}

export function saveEditorMode(mode: EditorMode): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(EDITOR_MODE_KEY, mode);
  } catch {
    // ignore
  }
}
