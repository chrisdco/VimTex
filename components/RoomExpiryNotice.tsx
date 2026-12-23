"use client";

import { useEffect, useState } from "react";
import { expiryNoticeKey, expiryStage } from "@/lib/room-expiry-notice";
import { expiryLabel } from "@/lib/room-library";
import { fetchRoomMeta, type RoomMetaPublic } from "@/lib/room-meta";

type RoomExpiryNoticeProps = {
  roomId: string | null;
  meta: RoomMetaPublic | null;
  /** Opens room settings. Leave out for people who may not change them. */
  onExtend?: () => void;
};

const CHECK_EVERY_MS = 5 * 60_000;

/** A quiet line above the note when the room expires within 3 days. */
export function RoomExpiryNotice({
  roomId,
  meta,
  onExtend,
}: RoomExpiryNoticeProps) {
  const [now, setNow] = useState(0);
  const [expiresAt, setExpiresAt] = useState<number | null>(null);
  const [hidden, setHidden] = useState<string | null>(null);
  const known = meta?.roomId === roomId ? (meta?.expiresAt ?? null) : null;

  useEffect(() => {
    setExpiresAt(known);
    setNow(Date.now());
    if (!roomId || known == null) return;
    let cancelled = false;
    const timer = window.setInterval(() => {
      setNow(Date.now());
      if (!expiryStage(known, Date.now())) return;
      // Someone else may have extended the room while this tab stayed open.
      void fetchRoomMeta(roomId)
        .then((fresh) => {
          if (!cancelled) setExpiresAt(fresh.expiresAt);
        })
        .catch(() => {
          // Offline: the last known time still stands.
        });
    }, CHECK_EVERY_MS);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [roomId, known]);

  const stage = now ? expiryStage(expiresAt, now) : null;
  if (!roomId || expiresAt == null || !stage) return null;
  const key = expiryNoticeKey(roomId, expiresAt, stage);
  if (hidden === key || readHidden(key)) return null;

  return (
    <div className="vt-expiry-notice" role="status">
      <p title={new Date(expiresAt).toLocaleString()}>
        This room {expiryLabel(expiresAt, now).text.toLowerCase()}. After that
        nobody can open it.
        {onExtend ? null : " Anyone who can edit it can extend it."}
      </p>
      {onExtend ? (
        <button type="button" onClick={onExtend}>
          Extend…
        </button>
      ) : null}
      <button
        type="button"
        aria-label="Hide expiry notice"
        onClick={() => {
          setHidden(key);
          try {
            sessionStorage.setItem(key, "1");
          } catch {
            // It stays hidden until the page reloads.
          }
        }}
      >
        Hide
      </button>
    </div>
  );
}

function readHidden(key: string): boolean {
  try {
    return sessionStorage.getItem(key) === "1";
  } catch {
    return false;
  }
}
