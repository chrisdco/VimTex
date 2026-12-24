import * as Y from "yjs";

/**
 * A copy, in this browser, of a note whose latest edits never reached the room
 * server. It holds the Yjs state, not just the text, so putting it back merges
 * with whatever others wrote meanwhile instead of overwriting or doubling it.
 */

const KEY = "vimtex:unsent:";

export type UnsentEdits = {
  update: Uint8Array;
  text: string;
  savedAt: number;
  /** Handed to the server; kept a little longer in case it stops before saving. */
  sent: boolean;
};

export function unsentKey(roomId: string): string {
  return KEY + roomId;
}

function toBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

/** False when the browser refused (storage full or blocked). */
export function saveUnsent(roomId: string, doc: Y.Doc, sent = false): boolean {
  try {
    localStorage.setItem(
      unsentKey(roomId),
      JSON.stringify({
        savedAt: Date.now(),
        sent,
        update: toBase64(Y.encodeStateAsUpdate(doc)),
      }),
    );
    return true;
  } catch {
    return false;
  }
}

export function loadUnsent(roomId: string): UnsentEdits | null {
  try {
    const raw = localStorage.getItem(unsentKey(roomId));
    if (!raw) return null;
    const saved = JSON.parse(raw) as {
      update: string;
      savedAt?: number;
      sent?: boolean;
    };
    const update = Uint8Array.from(atob(saved.update), (c) => c.charCodeAt(0));
    const doc = new Y.Doc();
    Y.applyUpdate(doc, update);
    const text = doc.getText("codemirror").toString();
    doc.destroy();
    return {
      update,
      text,
      savedAt: Number(saved.savedAt) || 0,
      sent: saved.sent === true,
    };
  } catch {
    // Blocked storage or a damaged copy: open the room without it.
    return null;
  }
}

export function clearUnsent(roomId: string): void {
  try {
    localStorage.removeItem(unsentKey(roomId));
  } catch {
    // Blocked storage: nothing was kept.
  }
}
