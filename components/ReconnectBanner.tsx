"use client";

import { useEffect, useRef, useState } from "react";
import { useWorkspace } from "@/components/workspace/WorkspaceContext";
import { notify } from "@/lib/toasts";
import type { CollabStatus } from "@/lib/types";
import type { JoinRefusal } from "@/lib/workspace-controller";

/** Joining has stopped. Each says what happens to the text on screen. */
const REFUSED: Record<JoinRefusal, string> = {
  "signed-out":
    "You are no longer signed in to this team. New edits stay only in this tab until you sign in again.",
  "no-access":
    "Your access to this room was taken away. What you type here is no longer saved.",
  "read-only":
    "You can now only read this room, so your last changes were not saved. Copy them before you reload.",
  link: "The link you used no longer opens this room. What you type here is no longer saved.",
};

type ReconnectBannerProps = {
  status: CollabStatus;
  /**
   * When true, copy mentions local buffering (Forge autosave).
   * Studio keeps edits only in the in-memory Yjs doc until reconnect.
   */
  localBuffer?: boolean;
};

export function ReconnectBanner({
  status,
  localBuffer = false,
}: ReconnectBannerProps) {
  const workspace = useWorkspace();
  const [online, setOnline] = useState(true);
  const wasConnectedRef = useRef(false);
  const lostRef = useRef(false);
  const prevStatusRef = useRef<CollabStatus | null>(null);

  useEffect(() => {
    setOnline(navigator.onLine);
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener("online", on);
    window.addEventListener("offline", off);
    return () => {
      window.removeEventListener("online", on);
      window.removeEventListener("offline", off);
    };
  }, []);

  useEffect(() => {
    const prev = prevStatusRef.current;
    prevStatusRef.current = status;

    if (status === "connected") {
      if (wasConnectedRef.current && lostRef.current) {
        notify.success("Back online — changes synced");
      }
      wasConnectedRef.current = true;
      lostRef.current = false;
      return;
    }

    if (prev === "connected" && status === "disconnected") {
      lostRef.current = true;
    }
  }, [status]);

  const disconnected = status === "disconnected";
  const reconnecting = status === "connecting" && wasConnectedRef.current;
  // Set only while a view-only visitor waits; stays during each quiet retry.
  const readersFull = Boolean(workspace?.readersFull) && status !== "connected";
  const refused = disconnected ? (workspace?.refused ?? null) : null;
  const teamId = workspace?.pass?.teamId;
  if (online && !disconnected && !reconnecting && !readersFull) return null;

  const message = refused
    ? REFUSED[refused]
    : online
    ? readersFull
      ? "This room is full of readers. It opens here when a place is free."
      : disconnected
      ? workspace?.tooLargeToSync
        ? "This note is too large to save. New edits stay only in this tab: export or copy them."
        : localBuffer
          ? "Connection lost — edits keep saving locally and will resync."
          : "Connection lost — edits stay in this tab until you reconnect."
      : "Reconnecting…"
    : localBuffer
      ? "You're offline — edits keep saving locally and will resync when you're back online."
      : "You're offline — edits stay in this tab until you're back online.";

  return (
    <div
      role="status"
      aria-live="polite"
      className={
        disconnected
          ? "vt-reconnect-banner"
          : "vt-reconnect-banner vt-reconnect-banner--reconnecting"
      }
    >
      <span className="vt-reconnect-banner__dot" aria-hidden />
      <span className="vt-reconnect-banner__text">{message}</span>
      {refused === "signed-out" && teamId ? (
        <a className="vt-reconnect-banner__cta" href={`/team/${teamId}`} target="_blank">
          Sign in
        </a>
      ) : null}
      {disconnected ? (
        <button
          type="button"
          className="vt-reconnect-banner__cta"
          onClick={() => workspace?.reconnect()}
        >
          {refused === "read-only"
            ? "Reload to read"
            : refused
              ? "Try again"
              : "Reconnect"}
        </button>
      ) : null}
    </div>
  );
}
