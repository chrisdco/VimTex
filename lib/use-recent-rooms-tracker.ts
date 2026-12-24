"use client";

import { useCallback, useEffect, useState } from "react";
import {
  clearRecentRooms,
  loadRecentRooms,
  recordRecentRoom,
  type RecentRoom,
} from "@/lib/recent-rooms";
import { notify } from "@/lib/toasts";

/** Track recent rooms whenever the active room changes. */
export function useRecentRoomsTracker(roomId: string | null): {
  recentRooms: RecentRoom[];
  clear: () => Promise<void>;
  refresh: () => void;
} {
  const [recentRooms, setRecentRooms] = useState<RecentRoom[]>([]);

  const refresh = useCallback(() => {
    setRecentRooms(loadRecentRooms());
  }, []);

  useEffect(() => {
    if (!roomId) return;
    recordRecentRoom(roomId);
    refresh();
  }, [roomId, refresh]);

  const clear = useCallback(async () => {
    // This also drops the keys, for every room on /rooms and not only the few
    // listed in the menu, and it has no undo.
    const ok = await notify.confirm({
      id: "vt-clear-rooms",
      message:
        "Forget every room in this browser, with its key? You need a share link to open them again.",
      confirmLabel: "Forget all",
      tone: "danger",
    });
    if (!ok) return;
    clearRecentRooms();
    setRecentRooms([]);
  }, []);

  return { recentRooms, clear, refresh };
}
