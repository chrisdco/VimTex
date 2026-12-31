"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useWorkspace } from "@/components/workspace/WorkspaceContext";
import { notify } from "@/lib/toasts";
import type { CollabStatus } from "@/lib/types";
import type { JoinRefusal } from "@/lib/workspace-controller";

/** Joining has stopped. Each says what happens to the text on screen. */
const REFUSED: Record<JoinRefusal, string> = {
  "signed-out":
    "You are no longer signed in to this team. What you type is kept in this browser until you sign in again.",
  "no-access":
    "Your access to this room was taken away. What you type here is no longer saved.",
  "read-only":
    "You can now only read this room, so your last changes were not saved. Copy them before you reload.",
  expired:
    "This room has expired, so nothing more is saved there. Your text is kept in this browser: copy it into a new room.",
  link: "The link you used no longer opens this room. What you type here is no longer saved.",
};

type ReconnectBannerProps = {
  status: CollabStatus;
};

const noSubscription = () => () => {};
/** Blips shorter than this are not worth a message. */
const SHOW_AFTER_MS = 800;

export function ReconnectBanner({
  status,
}: ReconnectBannerProps) {
  const workspace = useWorkspace();
  const [online, setOnline] = useState(true);
  const wasConnectedRef = useRef(false);
  const lostRef = useRef(false);
  const restoredRef = useRef(false);
  // Holds through every retry, so the message doesn't come and go with them.
  const [failing, setFailing] = useState(false);
  const [trouble, setTrouble] = useState(false);
  const saveFailed = useSyncExternalStore(
    workspace?.subscribeConnection ?? noSubscription,
    () => workspace?.unsentSaveFailed ?? false,
    () => false,
  );
  // Shown at once: no retry will change it.
  const refused = useSyncExternalStore(
    workspace?.subscribeConnection ?? noSubscription,
    () => workspace?.refused ?? null,
    () => null,
  );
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
    if (workspace?.restoredUnsent) restoredRef.current = true;

    if (status === "connected") {
      if (restoredRef.current) {
        notify.success("Text you wrote while disconnected is back in the room");
      } else if (wasConnectedRef.current && lostRef.current) {
        notify.success("Back online — changes synced");
      }
      restoredRef.current = false;
      wasConnectedRef.current = true;
      lostRef.current = false;
      return;
    }

    if (prev === "connected" && status === "disconnected") {
      lostRef.current = true;
    }
  }, [status, workspace]);

  useEffect(() => {
    if (status === "disconnected") setFailing(true);
    else if (status !== "connecting") setFailing(false);
  }, [status]);

  useEffect(() => {
    if (!failing) {
      setTrouble(false);
      return;
    }
    const timer = setTimeout(() => setTrouble(true), SHOW_AFTER_MS);
    return () => clearTimeout(timer);
  }, [failing]);

  // Set only while a view-only visitor waits; stays during each quiet retry.
  const readersFull = Boolean(workspace?.readersFull) && status !== "connected";
  const teamId = workspace?.pass?.teamId;
  if (online && !trouble && !readersFull && !refused) return null;

  const what = online
    ? wasConnectedRef.current
      ? "Connection lost."
      : "Can't reach this room yet."
    : "You're offline.";
  // Only an editor's browser keeps a copy, and only when it has the space.
  const onlyHere = refused === "expired" && (workspace?.readOnly || saveFailed);
  const message = onlyHere
    ? "This room has expired. Copy what you need before you close this page."
    : refused
      ? REFUSED[refused]
      : online && readersFull
        ? "This room is full of readers. It opens here when a place is free."
        : workspace?.tooLargeToSync
          ? "This note is too large to save. New edits stay only in this browser: export or copy them."
          : workspace?.readOnly
            ? `${what} New changes will show here when it's back.`
            : saveFailed
              ? `${what} This browser can't keep a copy: leave this tab open, or copy your text.`
              : `${what} What you type is kept in this browser and sent when it's back.`;

  return (
    <div
      role="status"
      aria-live="polite"
      className={
        trouble || refused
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
      {refused !== "expired" && (trouble || refused) ? (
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
