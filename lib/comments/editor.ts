import type { EditorView } from "@codemirror/view";

/**
 * The editor on screen. It is rebuilt when some settings change, so comments
 * ask for it here. Types only from CodeMirror: the page loads this before it.
 */

let current: EditorView | null = null;
const watchers = new Set<(view: EditorView | null) => void>();

export function setCommentEditor(view: EditorView | null): void {
  current = view;
  for (const watch of watchers) watch(view);
}

export const commentEditor = (): EditorView | null => current;

export function watchCommentEditor(
  watch: (view: EditorView | null) => void,
): () => void {
  watchers.add(watch);
  if (current) watch(current);
  return () => watchers.delete(watch);
}
