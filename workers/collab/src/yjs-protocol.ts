import * as Y from "yjs";
import * as syncProtocol from "y-protocols/sync";
import * as awarenessProtocol from "y-protocols/awareness";
import * as encoding from "lib0/encoding";
import * as decoding from "lib0/decoding";

export const MESSAGE_SYNC = 0;
export const MESSAGE_AWARENESS = 1;

export type SocketRole = "edit" | "view" | "legacy";

export type SocketAttachment = {
  role: SocketRole;
  awarenessIds: number[];
  /** The team member behind this socket, when they came with a pass. */
  memberId?: string;
  /** Their access ended and the socket is closing. */
  revoked?: boolean;
};

/**
 * Presence lives apart from the note, so a cursor renewal that wakes a
 * hibernated room doesn't read the whole note back from storage.
 */
export function createRoomAwareness(): awarenessProtocol.Awareness {
  const awareness = new awarenessProtocol.Awareness(new Y.Doc());
  // The built-in 3s timer would keep the object awake (and billed) while any
  // tab is open. Clients renew their own state; closes remove it.
  clearInterval(
    (awareness as unknown as { _checkInterval: ReturnType<typeof setInterval> })
      ._checkInterval,
  );
  awareness.setLocalState(null);
  return awareness;
}

/**
 * Client ids a socket speaks for after an update. Returns the same array when
 * nothing changed. The sender owns what it announced; a reconnect moves the id
 * off the old socket so that socket's late close can't clear live presence.
 */
export function nextAwarenessIds(
  current: number[],
  isSender: boolean,
  announced: number[],
  removed: number[],
): number[] {
  const drop = isSender ? removed : announced.concat(removed);
  const kept = current.filter((id) => !drop.includes(id));
  const gained = isSender ? announced.filter((id) => !kept.includes(id)) : [];
  return kept.length === current.length && gained.length === 0
    ? current
    : kept.concat(gained);
}

export function createRoomDoc(): Y.Doc {
  return new Y.Doc({ gc: true });
}

export function applyStoredState(doc: Y.Doc, stored: Uint8Array | null): void {
  if (stored && stored.byteLength > 0) {
    Y.applyUpdate(doc, stored);
  }
}

export function encodeDoc(doc: Y.Doc): Uint8Array {
  return Y.encodeStateAsUpdate(doc);
}

export function restoreCodemirror(doc: Y.Doc, text: string): void {
  const ytext = doc.getText("codemirror");
  doc.transact(() => {
    const len = ytext.length;
    if (len > 0) ytext.delete(0, len);
    if (text.length > 0) ytext.insert(0, text);
  }, "snapshot-restore");
}

export function decodeCodemirror(update: Uint8Array): string {
  const doc = new Y.Doc();
  try {
    Y.applyUpdate(doc, update);
    return doc.getText("codemirror").toString();
  } finally {
    doc.destroy();
  }
}

export function encodeCodemirror(text: string): Uint8Array {
  const doc = new Y.Doc();
  try {
    if (text.length > 0) doc.getText("codemirror").insert(0, text);
    return Y.encodeStateAsUpdate(doc);
  } finally {
    doc.destroy();
  }
}

export function handleIncoming(
  getDoc: () => Y.Doc,
  awareness: awarenessProtocol.Awareness,
  message: Uint8Array,
  role: SocketRole,
  sender: unknown = null,
): Uint8Array | null {
  const encoder = encoding.createEncoder();
  const decoder = decoding.createDecoder(message);
  const messageType = decoding.readVarUint(decoder);
  switch (messageType) {
    case MESSAGE_SYNC: {
      if (role === "view") {
        const syncType = decoding.readVarUint(decoder);
        if (syncType === syncProtocol.messageYjsSyncStep1) {
          encoding.writeVarUint(encoder, MESSAGE_SYNC);
          syncProtocol.writeSyncStep2(
            encoder,
            getDoc(),
            decoding.readVarUint8Array(decoder),
          );
          if (encoding.length(encoder) > 1) {
            return encoding.toUint8Array(encoder);
          }
        }
        return null;
      }
      encoding.writeVarUint(encoder, MESSAGE_SYNC);
      syncProtocol.readSyncMessage(decoder, encoder, getDoc(), null);
      if (encoding.length(encoder) > 1) {
        return encoding.toUint8Array(encoder);
      }
      return null;
    }
    case MESSAGE_AWARENESS: {
      awarenessProtocol.applyAwarenessUpdate(
        awareness,
        decoding.readVarUint8Array(decoder),
        sender,
      );
      return null;
    }
    default:
      return null;
  }
}

export function encodeSyncStep1(doc: Y.Doc): Uint8Array {
  const encoder = encoding.createEncoder();
  encoding.writeVarUint(encoder, MESSAGE_SYNC);
  syncProtocol.writeSyncStep1(encoder, doc);
  return encoding.toUint8Array(encoder);
}

export function encodeAwarenessStates(
  awareness: awarenessProtocol.Awareness,
): Uint8Array | null {
  const ids = Array.from(awareness.getStates().keys());
  if (ids.length === 0) return null;
  const encoder = encoding.createEncoder();
  encoding.writeVarUint(encoder, MESSAGE_AWARENESS);
  encoding.writeVarUint8Array(
    encoder,
    awarenessProtocol.encodeAwarenessUpdate(awareness, ids),
  );
  return encoding.toUint8Array(encoder);
}

export function encodeDocUpdate(update: Uint8Array): Uint8Array {
  const encoder = encoding.createEncoder();
  encoding.writeVarUint(encoder, MESSAGE_SYNC);
  syncProtocol.writeUpdate(encoder, update);
  return encoding.toUint8Array(encoder);
}

export function encodeAwarenessUpdate(
  awareness: awarenessProtocol.Awareness,
  changedClients: number[],
): Uint8Array {
  const encoder = encoding.createEncoder();
  encoding.writeVarUint(encoder, MESSAGE_AWARENESS);
  encoding.writeVarUint8Array(
    encoder,
    awarenessProtocol.encodeAwarenessUpdate(awareness, changedClients),
  );
  return encoding.toUint8Array(encoder);
}
