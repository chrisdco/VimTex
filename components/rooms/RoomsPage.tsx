"use client";

import Link from "next/link";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import { NewSheetDialog } from "@/components/NewSheetDialog";
import { TemplateVariablesDialog } from "@/components/TemplateVariablesDialog";
import { MoveRoomsDialog } from "@/components/rooms/MoveRoomsDialog";
import { RoomListItem } from "@/components/rooms/RoomListItem";
import { createRoomId, loadDisplayName } from "@/lib/collab";
import { dateStamp, downloadFile } from "@/lib/download-file";
import { ensureRoomCapabilities, RoomsNeedTeamError } from "@/lib/room-auth";
import {
  buildRoomRows,
  cleanText,
  filterRoomRows,
  MAX_ROOM_NAME,
  roomsToCsv,
  sortRoomRows,
  type RoomRow,
  type RoomSort,
} from "@/lib/room-library";
import {
  forgetRooms,
  loadRoomsState,
  putStartNote,
  restoreRooms,
  updateRoomEntry,
  type ForgottenRooms,
} from "@/lib/room-library-storage";
import { saveNote } from "@/lib/storage";
import {
  buildTemplateDefaults,
  extractTemplateVariables,
  fillTemplateVariables,
  getTemplateById,
  type SessionTemplate,
} from "@/lib/templates";
import { loadUiVariant, type UiVariant } from "@/lib/ui-variant";
import { useStudioColorTheme } from "@/lib/use-studio-color-theme";

type Notice = { text: string; undo?: ForgottenRooms };

const NO_ROOMS: ReadonlySet<string> = new Set();

/** A full load, as with a pasted link: the editor reads its room on start. */
function loadPage(url: string): void {
  window.location.assign(url);
}

export function RoomsPage() {
  /** null until the browser's storage has been read. */
  const [rows, setRows] = useState<RoomRow[] | null>(null);
  const [variant, setVariant] = useState<UiVariant>("studio");
  const [now, setNow] = useState(0);
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<RoomSort>("opened");
  const [picked, setPicked] = useState<ReadonlySet<string>>(NO_ROOMS);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [moveOpen, setMoveOpen] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [template, setTemplate] = useState<SessionTemplate | null>(null);
  const [defaults, setDefaults] = useState<Record<string, string>>({});
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const { theme, appearance } = useStudioColorTheme();

  const refresh = useCallback(() => {
    setRows(buildRoomRows(loadRoomsState()));
    setNow(Date.now());
  }, []);

  useEffect(() => {
    setVariant(loadUiVariant());
    refresh();
    // Another tab may open, rename or forget a room while this one is open.
    window.addEventListener("storage", refresh);
    window.addEventListener("pageshow", refresh);
    window.addEventListener("focus", refresh);
    return () => {
      window.removeEventListener("storage", refresh);
      window.removeEventListener("pageshow", refresh);
      window.removeEventListener("focus", refresh);
    };
  }, [refresh]);

  const shown = useMemo(
    () => sortRoomRows(filterRoomRows(rows ?? [], query), sort),
    [rows, query, sort],
  );
  // Only what is on screen counts, so a search never hides a selected room
  // that "Forget" would then remove.
  const selected = shown.filter((row) => picked.has(row.id));
  const selectedIds = new Set(selected.map((row) => row.id));
  const allSelected = shown.length > 0 && selected.length === shown.length;

  const forget = (targets: RoomRow[]) => {
    const undo = forgetRooms(targets.map((row) => row.id));
    setPicked(NO_ROOMS);
    setNotice({
      text:
        targets.length === 1
          ? `Forgot ${targets[0]!.label}.`
          : `Forgot ${targets.length} rooms.`,
      undo,
    });
    refresh();
    // The focused row is gone; keep keyboard users in the list.
    requestAnimationFrame(() => {
      (
        listRef.current?.querySelector<HTMLElement>("[data-room-link]") ??
        searchRef.current
      )?.focus();
    });
  };

  const exportList = () => {
    downloadFile(
      `vimtex-room-list-${dateStamp(Date.now())}.csv`,
      roomsToCsv(selected),
      "text/csv;charset=utf-8",
    );
    setNotice({ text: "Saved the list. It holds no keys." });
  };

  const startRoom = async (content: string) => {
    setCreating(true);
    setError(null);
    const roomId = createRoomId();
    try {
      // The key comes back in the response body and is kept in this browser.
      await ensureRoomCapabilities(roomId, { edit: null });
      if (loadUiVariant() === "forge") saveNote(roomId, content);
      else putStartNote(roomId, content);
      loadPage(`/?room=${encodeURIComponent(roomId)}`);
    } catch (err) {
      setCreating(false);
      setError(
        err instanceof RoomsNeedTeamError
          ? err.message
          : "The new room could not be made. Check your connection.",
      );
    }
  };

  const chooseTemplate = (id: string) => {
    setPickerOpen(false);
    const next = getTemplateById(id);
    if (!next?.content) {
      loadPage("/");
      return;
    }
    const variables = extractTemplateVariables(next.content);
    if (variables.length === 0) {
      void startRoom(next.content);
      return;
    }
    setDefaults(
      buildTemplateDefaults(variables, loadDisplayName() ?? undefined),
    );
    setTemplate(next);
  };

  const dialogOpen = moveOpen || pickerOpen || template != null;

  /** j / k move through the list and / goes to search, as in Vim. */
  const onKeyDown = (e: KeyboardEvent) => {
    if (dialogOpen || e.metaKey || e.ctrlKey || e.altKey) return;
    const target = e.target as HTMLElement;
    if (target.matches("input:not([type=checkbox]), select, textarea")) return;
    if (e.key === "/") {
      e.preventDefault();
      searchRef.current?.focus();
      return;
    }
    if (e.key !== "j" && e.key !== "k") return;
    const links = Array.from(
      listRef.current?.querySelectorAll<HTMLElement>("[data-room-link]") ?? [],
    );
    if (links.length === 0) return;
    e.preventDefault();
    const row = target.closest("[data-room-id]");
    const at = links.findIndex((link) => row?.contains(link));
    const next = at < 0 ? 0 : at + (e.key === "j" ? 1 : -1);
    links[Math.max(0, Math.min(links.length - 1, next))]!.focus();
  };

  const studio = variant === "studio";

  return (
    <div
      className={studio ? "app-shell ui-studio vt-rooms" : "app-shell vt-rooms"}
      data-vt-theme={studio ? theme : undefined}
      data-vt-appearance={studio ? appearance : undefined}
      onKeyDown={onKeyDown}
      tabIndex={-1}
    >
      <main className="vt-rooms__page">
        <header className="vt-rooms__head">
          <div>
            <p className="vt-brand text-ink">VimTex</p>
            <h1>Your rooms</h1>
            <p className="vt-rooms__intro">
              This list is kept in this browser only. There are no accounts, so
              if you clear your browser data the list and its keys are gone.{" "}
              <Link href="/team" className="vt-rooms__teams">
                Teams
              </Link>{" "}
              keep a shared list.
            </p>
          </div>
          <div className="vt-rooms__head-actions">
            <button
              type="button"
              className="vt-rooms-btn"
              onClick={() => setMoveOpen(true)}
            >
              Move to another browser
            </button>
            <button
              type="button"
              className="vt-rooms-btn"
              disabled={creating}
              onClick={() => setPickerOpen(true)}
            >
              {creating ? "Making the room…" : "From a template"}
            </button>
            {/* No prefetch: opening "/" is what makes a room. */}
            <Link
              href="/"
              prefetch={false}
              className="vt-rooms-btn vt-rooms-btn--solid"
            >
              New room
            </Link>
          </div>
        </header>

        {error ? (
          <p role="alert" className="vt-rooms-error">
            {error}
          </p>
        ) : null}

        {rows == null ? (
          <p className="vt-rooms__empty">Reading your rooms…</p>
        ) : rows.length === 0 ? (
          <div className="vt-rooms__empty">
            <h2>No rooms yet</h2>
            <p>
              Rooms show up here once you open them in this browser. If you have
              rooms in another browser, save a file there with Move to another
              browser, then add it here the same way.
            </p>
          </div>
        ) : (
          <>
            <div className="vt-rooms__tools">
              <input
                ref={searchRef}
                type="search"
                className="vt-rooms-input vt-rooms__search"
                placeholder="Search by title, name or id"
                aria-label="Search rooms"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Escape" && !query) e.currentTarget.blur();
                }}
              />
              <label className="vt-rooms__sort">
                Sort by
                <select
                  className="vt-rooms-input"
                  value={sort}
                  onChange={(e) => setSort(e.target.value as RoomSort)}
                >
                  <option value="opened">Last opened</option>
                  <option value="title">Title</option>
                  <option value="expiry">Expires soonest</option>
                </select>
              </label>
            </div>

            <div className="vt-rooms__bar">
              <label className="vt-rooms-checkline">
                <input
                  type="checkbox"
                  checked={allSelected}
                  disabled={shown.length === 0}
                  ref={(el) => {
                    if (el) {
                      el.indeterminate = selected.length > 0 && !allSelected;
                    }
                  }}
                  onChange={(e) =>
                    setPicked(
                      e.target.checked
                        ? new Set(shown.map((row) => row.id))
                        : NO_ROOMS,
                    )
                  }
                  aria-label="Select all rooms shown"
                />
                <span aria-live="polite">
                  {selected.length > 0
                    ? `${selected.length} selected`
                    : `${shown.length} room${shown.length === 1 ? "" : "s"}`}
                </span>
              </label>
              {selected.length > 0 ? (
                <div className="vt-rooms__bulk">
                  <button
                    type="button"
                    className="vt-rooms-btn"
                    onClick={exportList}
                  >
                    Export list (no keys)
                  </button>
                  <button
                    type="button"
                    className="vt-rooms-btn"
                    onClick={() => forget(selected)}
                  >
                    Forget selected
                  </button>
                </div>
              ) : null}
            </div>

            {shown.length === 0 ? (
              <div className="vt-rooms__empty">
                <p>No room matches “{query}”.</p>
                <button
                  type="button"
                  className="vt-rooms-btn"
                  onClick={() => {
                    setQuery("");
                    searchRef.current?.focus();
                  }}
                >
                  Clear search
                </button>
              </div>
            ) : (
              <ul ref={listRef} className="vt-rooms__list" aria-label="Rooms">
                {shown.map((room) => (
                  <RoomListItem
                    key={room.id}
                    room={room}
                    now={now}
                    selected={picked.has(room.id)}
                    onSelect={(on) => {
                      const next = new Set(picked);
                      if (on) next.add(room.id);
                      else next.delete(room.id);
                      setPicked(next);
                    }}
                    onPin={() => {
                      updateRoomEntry(room.id, { pinned: !room.pinned });
                      refresh();
                    }}
                    onRename={(name) => {
                      updateRoomEntry(room.id, {
                        name: cleanText(name, MAX_ROOM_NAME) || undefined,
                      });
                      refresh();
                    }}
                    onForget={() => forget([room])}
                  />
                ))}
              </ul>
            )}
            <p className="vt-rooms__foot">
              Expiry is what this browser last saw. Forget removes a room from
              this browser, with its key. It does not delete the room.
              <span className="vt-rooms__keys">
                <kbd>j</kbd> <kbd>k</kbd> to move, <kbd>/</kbd> to search
              </span>
            </p>
          </>
        )}
      </main>

      <div className="vt-rooms-notice-slot" role="status">
        {notice ? (
          <div className="vt-rooms-notice vt-elevated">
            <span>{notice.text}</span>
            {notice.undo ? (
              <button
                type="button"
                className="vt-rooms-btn"
                onClick={() => {
                  restoreRooms(notice.undo!);
                  setNotice(null);
                  refresh();
                }}
              >
                Undo
              </button>
            ) : null}
            <button
              type="button"
              className="vt-rooms-btn vt-rooms-btn--quiet"
              onClick={() => setNotice(null)}
            >
              Dismiss
            </button>
          </div>
        ) : null}
      </div>

      <NewSheetDialog
        open={pickerOpen}
        onClose={() => setPickerOpen(false)}
        onSelect={chooseTemplate}
      />
      <TemplateVariablesDialog
        open={template != null}
        template={template}
        defaults={defaults}
        onClose={() => setTemplate(null)}
        onSubmit={(values) => {
          if (!template) return;
          setTemplate(null);
          void startRoom(fillTemplateVariables(template.content, values));
        }}
      />
      {moveOpen ? (
        <MoveRoomsDialog
          rows={rows ?? []}
          selectedIds={selectedIds}
          onClose={() => setMoveOpen(false)}
          onImported={(text) => {
            setMoveOpen(false);
            setNotice({ text });
            refresh();
          }}
        />
      ) : null}
    </div>
  );
}
