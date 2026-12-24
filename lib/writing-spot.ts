/**
 * Where people are writing right now. The preview and the error strip use it
 * to tell an equation that is unfinished from one that is wrong.
 */

/** After this long without a change, an equation is judged as it stands. */
export const SETTLE_MS = 2_500;

type Spot = { at: number; settled: boolean };
type MapPos = (pos: number) => number;

let own: Spot | null = null;
let peer: Spot | null = null;
let version = 0;
let timer: ReturnType<typeof setTimeout> | null = null;
const listeners = new Set<() => void>();
const caretListeners = new Set<() => void>();

function changed(): void {
  version += 1;
  for (const listener of listeners) listener();
}

/** Someone changed the text at `at`; `map` moves the other spot along. */
export function noteWritten(at: number, isOwn: boolean, map: MapPos): void {
  if (isOwn) {
    own = { at, settled: false };
    if (peer) peer = { ...peer, at: map(peer.at) };
  } else {
    peer = { at, settled: false };
    if (own) own = { ...own, at: map(own.at) };
  }
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => {
    timer = null;
    peer = null;
    if (own) own = { ...own, settled: true };
    changed();
  }, SETTLE_MS);
}

/** The caret left the place it was writing at, so that equation is done. */
export function doneWriting(): void {
  if (!own) return;
  own = null;
  changed();
}

/**
 * Where inside `from`–`to` someone is writing, or null. A pause ends it, except
 * in an equation with no closer yet: thinking half-way through is not an error.
 */
export function writingSpotIn(
  from: number,
  to: number,
  open = false,
): number | null {
  for (const spot of [own, peer]) {
    if (!spot || spot.at < from || spot.at > to) continue;
    if (!spot.settled || open) return spot.at;
  }
  return null;
}

/** The last change came from this person and the caret is still there. */
export function isWriting(): boolean {
  return own !== null;
}

export function subscribeWriting(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function writingVersion(): number {
  return version;
}

export function caretMoved(): void {
  for (const listener of caretListeners) listener();
}

export function subscribeCaret(listener: () => void): () => void {
  caretListeners.add(listener);
  return () => caretListeners.delete(listener);
}
