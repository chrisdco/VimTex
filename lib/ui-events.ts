const OPEN_PREFERENCES_EVENT = "vimtex:open-preferences";
const OPEN_NOTE_IMPORT_EVENT = "vimtex:open-note-import";
const OPEN_SHARE_EVENT = "vimtex:open-share";

export function openShare(): void {
  window.dispatchEvent(new CustomEvent(OPEN_SHARE_EVENT));
}

export function subscribeOpenShare(handler: () => void): () => void {
  const listener = () => handler();
  window.addEventListener(OPEN_SHARE_EVENT, listener);
  return () => window.removeEventListener(OPEN_SHARE_EVENT, listener);
}

/** Full page load, so the editor's unsaved-text warning still applies. */
export function openRoomsPage(): void {
  window.location.assign("/rooms");
}

export function openPreferences(): void {
  window.dispatchEvent(new CustomEvent(OPEN_PREFERENCES_EVENT));
}

export function subscribeOpenPreferences(handler: () => void): () => void {
  const listener = () => handler();
  window.addEventListener(OPEN_PREFERENCES_EVENT, listener);
  return () => window.removeEventListener(OPEN_PREFERENCES_EVENT, listener);
}

export function openNoteImport(): void {
  window.dispatchEvent(new CustomEvent(OPEN_NOTE_IMPORT_EVENT));
}

export function subscribeOpenNoteImport(handler: () => void): () => void {
  const listener = () => handler();
  window.addEventListener(OPEN_NOTE_IMPORT_EVENT, listener);
  return () => window.removeEventListener(OPEN_NOTE_IMPORT_EVENT, listener);
}
