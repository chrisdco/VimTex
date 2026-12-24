/**
 * Browser storage for "Your rooms". Everything stays in this browser.
 * Keys are kept by room-access.ts; this adds titles, private names, pins and
 * the last known expiry, which the 8-item recent list has no room for.
 */

import {
  loadRecentRooms,
  removeRecentRoom,
  restoreRecentRooms,
  type RecentRoom,
} from "./recent-rooms.ts";
import {
  loadAllRoomAccess,
  saveManyRoomAccess,
  saveRoomAccess,
} from "./room-access.ts";
import {
  isSafeRoomId,
  normalizeLibrary,
  type MergeResult,
  type RoomKeyMap,
  type RoomLibrary,
  type RoomLibraryEntry,
} from "./room-library.ts";
import { clearUnsent, unsentKey } from "./unsent-edits.ts";

export const ROOM_LIBRARY_KEY = "vimtex:roomLibrary";
const START_NOTE_PREFIX = "vimtex:startNote:";

export function loadRoomLibrary(): RoomLibrary {
  if (typeof window === "undefined") return {};
  try {
    return normalizeLibrary(
      JSON.parse(localStorage.getItem(ROOM_LIBRARY_KEY) ?? "null"),
    );
  } catch {
    return {};
  }
}

function saveRoomLibrary(library: RoomLibrary): boolean {
  if (typeof window === "undefined") return false;
  try {
    localStorage.setItem(ROOM_LIBRARY_KEY, JSON.stringify(library));
    return true;
  } catch {
    return false;
  }
}

/** Change some fields of one room. `undefined` removes a field. */
export function updateRoomEntry(
  id: string,
  patch: RoomLibraryEntry,
): void {
  if (!isSafeRoomId(id)) return;
  const library = loadRoomLibrary();
  library[id] = { ...library[id], ...patch };
  saveRoomLibrary(library);
}

/** The team this browser opens the room through, if any. */
export function teamOfRoom(id: string): string | null {
  return loadRoomLibrary()[id]?.team ?? null;
}

export function loadRoomsState(): {
  library: RoomLibrary;
  recent: RecentRoom[];
  keys: RoomKeyMap;
} {
  return {
    library: loadRoomLibrary(),
    recent: loadRecentRooms(),
    keys: loadAllRoomAccess(),
  };
}

/** Local values that belong to one room and nothing else. */
function perRoomKeys(id: string): string[] {
  return [`vimtex:note:${id}`, `vimtex:aiRoom:${id}`, `vimtex:commentAs:${id}`];
}

export type ForgottenRooms = {
  library: RoomLibrary;
  keys: RoomKeyMap;
  recent: RecentRoom[];
  values: Array<[string, string]>;
  tabs: string | null;
};

const TABS_KEY = "vimtex:tabs";

/** Take rooms out of the saved Forge tabs, or they would reopen by themselves.
 * Returns the old value when it changed, for undo. */
function removeFromTabs(ids: ReadonlySet<string>): string | null {
  const raw = localStorage.getItem(TABS_KEY);
  if (!raw) return null;
  const session = JSON.parse(raw) as {
    tabs?: Array<{ roomId?: string }>;
    activeRoomId?: string;
  };
  if (!Array.isArray(session.tabs)) return null;
  const tabs = session.tabs.filter((tab) => !ids.has(tab?.roomId ?? ""));
  if (tabs.length === session.tabs.length) return null;
  if (tabs.length === 0) localStorage.removeItem(TABS_KEY);
  else localStorage.setItem(TABS_KEY, JSON.stringify({ ...session, tabs }));
  return raw;
}

/** Remove everything this browser holds about the rooms; returns it for undo. */
export function forgetRooms(ids: readonly string[]): ForgottenRooms {
  const wanted = new Set(ids);
  const state = loadRoomsState();
  const pick = <T,>(all: Record<string, T>) =>
    Object.fromEntries(Object.entries(all).filter(([id]) => wanted.has(id)));
  const forgotten: ForgottenRooms = {
    library: pick(state.library),
    keys: pick(state.keys),
    recent: state.recent.filter((r) => wanted.has(r.id)),
    values: [],
    tabs: null,
  };
  for (const id of wanted) {
    delete state.library[id];
    removeRecentRoom(id);
  }
  saveRoomLibrary(state.library);
  try {
    for (const id of wanted) {
      for (const key of perRoomKeys(id)) {
        const value = localStorage.getItem(key);
        if (value == null) continue;
        forgotten.values.push([key, value]);
        localStorage.removeItem(key);
      }
      const unsent = localStorage.getItem(unsentKey(id));
      if (unsent != null) {
        forgotten.values.push([unsentKey(id), unsent]);
        clearUnsent(id);
      }
      sessionStorage.removeItem(`vimtex:roomAuth:${id}`);
      sessionStorage.removeItem(`vimtex:roomEdit:${id}`);
    }
    forgotten.tabs = removeFromTabs(wanted);
  } catch {
    // Private browsing or a damaged tab list: nothing more to remove.
  }
  return forgotten;
}

export function restoreRooms(forgotten: ForgottenRooms): void {
  saveRoomLibrary({ ...loadRoomLibrary(), ...forgotten.library });
  for (const [id, keys] of Object.entries(forgotten.keys)) {
    saveRoomAccess(id, keys);
  }
  restoreRecentRooms(forgotten.recent);
  try {
    for (const [key, value] of forgotten.values) {
      localStorage.setItem(key, value);
    }
    if (forgotten.tabs) localStorage.setItem(TABS_KEY, forgotten.tabs);
  } catch {
    // Quota — the keys above matter most and are already back.
  }
}

/** Write a merge. False means the browser refused to store all of it. */
export function applyMerge(merge: MergeResult): boolean {
  const ids = [...merge.added, ...merge.updated];
  saveManyRoomAccess(
    Object.fromEntries(
      ids.flatMap((id) => (merge.keys[id] ? [[id, merge.keys[id]]] : [])),
    ),
  );
  const saved = saveRoomLibrary(merge.library);
  const stored = loadAllRoomAccess();
  return (
    saved &&
    ids.every(
      (id) =>
        stored[id]?.edit === merge.keys[id]?.edit &&
        stored[id]?.view === merge.keys[id]?.view,
    )
  );
}

const startNotes = new Map<string, string>();

/** Hand a filled-in template to the editor page for a room just created. */
export function putStartNote(roomId: string, content: string): void {
  try {
    sessionStorage.setItem(START_NOTE_PREFIX + roomId, content);
  } catch {
    // The room then simply opens empty.
  }
}

/** Read it once per page load (React may run the caller's effect twice). */
export function takeStartNote(roomId: string): string | null {
  const seen = startNotes.get(roomId);
  if (seen != null) return seen;
  try {
    const content = sessionStorage.getItem(START_NOTE_PREFIX + roomId);
    if (content == null) return null;
    sessionStorage.removeItem(START_NOTE_PREFIX + roomId);
    startNotes.set(roomId, content);
    return content;
  } catch {
    return null;
  }
}
