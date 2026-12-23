"use client";

import { loadRoomLibrary } from "@/lib/room-library-storage";

/** Private name or note title for a recent room; its id when neither is known. */
export function RecentRoomLabel({ id }: { id: string }) {
  const entry = loadRoomLibrary()[id];
  const label = entry?.name ?? entry?.title;
  return (
    <span
      className={
        label ? "vt-header-menu__label" : "vt-header-menu__label font-mono"
      }
    >
      {label ?? id}
    </span>
  );
}
