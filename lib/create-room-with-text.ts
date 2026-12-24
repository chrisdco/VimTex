import * as Y from "yjs";
import { WebsocketProvider } from "y-websocket";
import { createRoomId, getCollabWsBase } from "@/lib/collab";
import { YJS_TEXT_KEY } from "@/lib/collab-contract";
import { ensureRoomCapabilities } from "@/lib/room-auth";

const SYNC_TIMEOUT_MS = 12_000;

/**
 * Create a room that already holds `content`, and resolve with its id and key.
 * Resolves only after a second connection has read the text back from the
 * server, so the caller can leave the page without losing it.
 */
export async function createRoomHolding(
  content: string,
): Promise<{ roomId: string; edit: string }> {
  const roomId = createRoomId();
  const { edit } = await ensureRoomCapabilities(roomId, { edit: "" });

  const doc = new Y.Doc();
  doc.getText(YJS_TEXT_KEY).insert(0, content);
  const readBack = new Y.Doc();
  const providers: WebsocketProvider[] = [];
  const join = (target: Y.Doc) => {
    const provider = new WebsocketProvider(getCollabWsBase(), roomId, target, {
      params: { edit },
      disableBc: true,
    });
    provider.awareness.setLocalState(null);
    providers.push(provider);
  };

  try {
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error("The room service did not answer.")),
        SYNC_TIMEOUT_MS,
      );
      readBack.getText(YJS_TEXT_KEY).observe((_event, tr) => {
        if (tr.doc.getText(YJS_TEXT_KEY).toString() !== content) return;
        clearTimeout(timer);
        resolve();
      });
      join(doc);
      join(readBack);
    });
  } finally {
    for (const provider of providers) provider.destroy();
    doc.destroy();
    readBack.destroy();
  }

  return { roomId, edit };
}

/** The same, resolving with the room's edit link. */
export async function createRoomWithText(
  content: string,
  origin: string,
): Promise<string> {
  const { roomId, edit } = await createRoomHolding(content);
  const url = new URL("/", origin);
  url.searchParams.set("room", roomId);
  url.hash = new URLSearchParams({ edit }).toString();
  return url.toString();
}
