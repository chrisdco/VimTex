"use client";

import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useLiveSession } from "@/components/live/use-live-session";
import { Avatar } from "@/components/presence/Avatar";
import type { PeerInfo } from "@/lib/types";

/** The people list behind "2 online": follow, present and point live here. */
export function LivePeople({
  peers,
  selfClientId,
}: {
  peers: PeerInfo[];
  selfClientId?: number | null;
}) {
  const { session, live, readOnly } = useLiveSession();
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const panelId = useId();

  useEffect(() => {
    if (!open) return;
    panelRef.current?.focus();
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (panelRef.current?.contains(target)) return;
      if (triggerRef.current?.contains(target)) return;
      setOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    return () =>
      document.removeEventListener("pointerdown", onPointerDown, true);
  }, [open]);

  if (!session) return <span className="shrink-0">{peers.length} online</span>;

  const close = (refocus = true) => {
    setOpen(false);
    if (refocus) triggerRef.current?.focus();
  };
  const others = peers.filter((peer) => peer.clientId !== selfClientId);
  const self = peers.find((peer) => peer.clientId === selfClientId);
  const host =
    triggerRef.current?.closest(".app-shell") ??
    (typeof document === "undefined" ? null : document.body);

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        className="vt-live-people__trigger"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        title="People in this room"
        onClick={() => setOpen((v) => !v)}
      >
        {peers.length} online
        <svg width="8" height="8" viewBox="0 0 8 8" fill="none" aria-hidden>
          <path d="M1.5 5.5 4 3l2.5 2.5" stroke="currentColor" strokeWidth="1.2" />
        </svg>
      </button>
      {open && host
        ? createPortal(
            <div
              ref={panelRef}
              id={panelId}
              role="dialog"
              aria-label="People in this room"
              tabIndex={-1}
              className="vt-live-people"
              onKeyDown={(event) => {
                if (event.key !== "Escape") return;
                event.preventDefault();
                event.stopPropagation();
                close();
              }}
              onBlur={(event) => {
                const next = event.relatedTarget;
                if (!next || event.currentTarget.contains(next)) return;
                if (next !== triggerRef.current) close(false);
              }}
            >
              <ul>
                {others.map((peer) => {
                  const isFollowed = live.following?.id === peer.clientId;
                  const doing = live.presenters.includes(peer.clientId)
                    ? "Presenting"
                    : live.followers.includes(peer.clientId)
                      ? "Following you"
                      : null;
                  const note = [peer.guest && "Guest", doing].filter(Boolean).join(" · ");
                  return (
                    <li key={peer.clientId}>
                      <Avatar
                        name={peer.name}
                        color={peer.color}
                        avatarUrl={peer.avatarUrl}
                        size={24}
                      />
                      <span className="vt-live-people__name">
                        <span>{peer.name}</span>
                        {note ? <small>{note}</small> : null}
                      </span>
                      <button
                        type="button"
                        className="vt-live-btn"
                        aria-label={
                          isFollowed
                            ? `Stop following ${peer.name}`
                            : `Follow ${peer.name}`
                        }
                        onClick={() => {
                          if (isFollowed) session.stopFollowing();
                          else session.follow(peer.clientId);
                          close();
                        }}
                      >
                        {isFollowed ? "Stop" : "Follow"}
                      </button>
                    </li>
                  );
                })}
                {self ? (
                  <li>
                    <Avatar
                      name={self.name}
                      color={self.color}
                      avatarUrl={self.avatarUrl}
                      size={24}
                    />
                    <span className="vt-live-people__name">
                      <span>{self.name}</span>
                      <small>{self.guest ? "You · Guest" : "You"}</small>
                    </span>
                  </li>
                ) : null}
              </ul>
              {others.length === 0 ? (
                <p>Share the room link to have someone here to follow.</p>
              ) : null}
              <div className="vt-live-people__actions">
                {readOnly ? null : (
                  <button
                    type="button"
                    onClick={() => {
                      if (live.presenting) session.stopPresenting();
                      else session.startPresenting();
                      close();
                    }}
                  >
                    {live.presenting
                      ? "Stop presenting"
                      : "Ask everyone to follow me"}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    close();
                    session.setPointMode(true);
                  }}
                >
                  Point at an equation
                  <small className="vt-live-fine">or Alt and click it</small>
                </button>
              </div>
            </div>,
            host,
          )
        : null}
    </>
  );
}
