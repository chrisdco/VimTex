"use client";

import { useRef, useState } from "react";
import { roomHref } from "@/lib/collab";
import {
  accessLabel,
  expiryLabel,
  MAX_ROOM_NAME,
  openedLabel,
  type RoomRow,
} from "@/lib/room-library";

type RoomListItemProps = {
  room: RoomRow;
  now: number;
  selected: boolean;
  onSelect: (selected: boolean) => void;
  onPin: () => void;
  onRename: (name: string) => void;
  onForget: () => void;
};

const NO_KEY_HELP =
  "This browser has no key for this room. It may ask for a share link.";

export function RoomListItem({
  room,
  now,
  selected,
  onSelect,
  onPin,
  onRename,
  onForget,
}: RoomListItemProps) {
  const [draft, setDraft] = useState<string | null>(null);
  const renameRef = useRef<HTMLButtonElement>(null);
  const expiry = expiryLabel(room.expiresAt, now);

  const finish = (save: boolean) => {
    if (save && draft != null) onRename(draft);
    setDraft(null);
    requestAnimationFrame(() => renameRef.current?.focus());
  };

  return (
    <li
      className={selected ? "vt-room vt-room--selected" : "vt-room"}
      data-room-id={room.id}
    >
      <label className="vt-room__check">
        <input
          type="checkbox"
          checked={selected}
          onChange={(e) => onSelect(e.target.checked)}
          aria-label={`Select ${room.label}`}
        />
      </label>

      <div className="vt-room__main">
        {draft == null ? (
          <a
            className="vt-room__title"
            // Only the room id. The key stays in this browser's storage.
            href={roomHref(room.id, room.team)}
            data-room-link
          >
            {room.label}
          </a>
        ) : (
          <form
            className="vt-room__rename"
            onSubmit={(e) => {
              e.preventDefault();
              finish(true);
            }}
          >
            <input
              autoFocus
              className="vt-rooms-input"
              value={draft}
              maxLength={MAX_ROOM_NAME}
              placeholder={room.title ?? "Private name"}
              aria-label={`Private name for ${room.label}`}
              onChange={(e) => setDraft(e.target.value)}
              onFocus={(e) => e.target.select()}
              onKeyDown={(e) => {
                if (e.key === "Escape") finish(false);
              }}
            />
            <button type="submit" className="vt-rooms-btn vt-rooms-btn--solid">
              Save
            </button>
            <button
              type="button"
              className="vt-rooms-btn"
              onClick={() => finish(false)}
            >
              Cancel
            </button>
          </form>
        )}
        <p className="vt-room__sub">
          {room.name && room.title ? (
            <span className="vt-room__note-title">{room.title}</span>
          ) : null}
          <span className="vt-room__id">{room.id}</span>
        </p>
      </div>

      <dl className="vt-room__facts">
        <div className="vt-room__opened">
          <dt>Last opened</dt>
          <dd
            title={
              room.openedAt
                ? new Date(room.openedAt).toLocaleString()
                : undefined
            }
          >
            {openedLabel(room.openedAt, now)}
          </dd>
        </div>
        <div className="vt-room__access">
          <dt>Access</dt>
          <dd
            data-access={room.access}
            title={room.access === "none" ? NO_KEY_HELP : undefined}
          >
            {accessLabel(room.access)}
          </dd>
        </div>
        <div className="vt-room__expiry">
          <dt>Expiry</dt>
          <dd
            data-tone={expiry.tone}
            title={
              typeof room.expiresAt === "number"
                ? `${new Date(room.expiresAt).toLocaleString()}, as last seen here`
                : undefined
            }
          >
            {expiry.text}
          </dd>
        </div>
      </dl>

      <div className="vt-room__actions">
        <button
          type="button"
          className="vt-rooms-btn vt-rooms-btn--quiet vt-room__pin"
          aria-pressed={room.pinned}
          aria-label={`Pin ${room.label}`}
          onClick={onPin}
        >
          {room.pinned ? "Pinned" : "Pin"}
        </button>
        <button
          ref={renameRef}
          type="button"
          className="vt-rooms-btn vt-rooms-btn--quiet"
          aria-label={`Rename ${room.label}`}
          onClick={() => setDraft(room.name ?? "")}
        >
          Rename
        </button>
        <button
          type="button"
          className="vt-rooms-btn vt-rooms-btn--quiet"
          aria-label={`Forget ${room.label}`}
          onClick={onForget}
        >
          Forget
        </button>
      </div>
    </li>
  );
}
