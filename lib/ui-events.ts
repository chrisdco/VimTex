const OPEN_PREFERENCES_EVENT = "vimtex:open-preferences";
const OPEN_NOTE_IMPORT_EVENT = "vimtex:open-note-import";
const OPEN_SHARE_EVENT = "vimtex:open-share";
const LIVE_ACTION_EVENT = "vimtex:live-action";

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

/** Palette entries for follow and point; handled by components/live. */
export type LiveAction = "present" | "point";

export function runLiveAction(action: LiveAction): void {
  window.dispatchEvent(new CustomEvent(LIVE_ACTION_EVENT, { detail: action }));
}

export function subscribeLiveAction(
  handler: (action: LiveAction) => void,
): () => void {
  const listener = (event: Event) =>
    handler((event as CustomEvent<LiveAction>).detail);
  window.addEventListener(LIVE_ACTION_EVENT, listener);
  return () => window.removeEventListener(LIVE_ACTION_EVENT, listener);
}
