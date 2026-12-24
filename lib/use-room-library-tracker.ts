"use client";

import { useEffect } from "react";
import { deriveDocumentTitle } from "@/lib/document-title";
import { updateRoomEntry } from "@/lib/room-library-storage";
import type { RoomMetaPublic } from "@/lib/room-meta";

/** Remember title, last opened and expiry of the open room for /rooms. */
export function useRoomLibraryTracker(
  roomId: string | null,
  note: string,
  meta: RoomMetaPublic | null,
): void {
  useEffect(() => {
    if (roomId) updateRoomEntry(roomId, { openedAt: Date.now() });
  }, [roomId]);

  useEffect(() => {
    if (!roomId || meta?.roomId !== roomId) return;
    updateRoomEntry(roomId, { expiresAt: meta.expiresAt });
  }, [roomId, meta]);

  useEffect(() => {
    if (!roomId || !note.trim()) return;
    const timer = window.setTimeout(() => {
      const title = deriveDocumentTitle(note);
      if (title !== "Untitled") updateRoomEntry(roomId, { title });
    }, 800);
    return () => window.clearTimeout(timer);
  }, [roomId, note]);
}
