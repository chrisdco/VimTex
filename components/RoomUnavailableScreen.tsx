"use client";

import { useEffect, useRef, useState } from "react";
import { KeptText } from "@/components/KeptText";

type RoomUnavailableScreenProps = {
  /** Omit when there is no room yet: making a new one is what failed. */
  roomId?: string | null;
  /** A reason about this room. Without one, the room service is not answering. */
  message?: string | null;
  onRetry: () => Promise<void>;
};

const FIRST_RETRY_MS = 5_000;
const MAX_RETRY_MS = 60_000;

/**
 * Shown when a room cannot be loaded or made. Never present this as a blank
 * new room — that would look like data loss.
 */
export function RoomUnavailableScreen({
  roomId,
  message,
  onRetry,
}: RoomUnavailableScreenProps) {
  const [trying, setTrying] = useState(false);
  const [tries, setTries] = useState(0);
  const mounted = useRef(true);
  const retryRef = useRef(onRetry);
  useEffect(() => {
    retryRef.current = onRetry;
  });
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const retry = async () => {
    setTrying(true);
    await retryRef.current();
    if (!mounted.current) return;
    setTrying(false);
    setTries((n) => n + 1);
  };

  const automatic = !message;
  useEffect(() => {
    if (!automatic || trying) return;
    const wait = Math.min(FIRST_RETRY_MS * 2 ** tries, MAX_RETRY_MS);
    const timer = setTimeout(() => void retry(), wait);
    return () => clearTimeout(timer);
  }, [automatic, trying, tries]);

  return (
    <div className="flex min-h-dvh flex-col items-center justify-center gap-2 px-4 py-8 text-center text-ink">
      <p className="vt-brand">VimTex</p>
      <h1 className="text-lg font-semibold">
        {roomId ? "This room can't be opened right now" : "A new room can't be made right now"}
      </h1>
      <p className="max-w-sm text-sm text-mute">
        {message ||
          `The service that keeps rooms isn't answering.${
            roomId ? " This does not delete the room." : ""
          } Leave this page open: it keeps trying and opens by itself.`}
      </p>
      <button
        type="button"
        className="vt-btn mt-4"
        disabled={trying}
        onClick={() => void retry()}
      >
        {trying ? "Trying…" : "Try now"}
      </button>
      {roomId && message ? (
        <button
          type="button"
          className="vt-btn mt-2"
          onClick={() => {
            window.location.assign("/");
          }}
        >
          Start a new room
        </button>
      ) : null}
      <KeptText roomId={roomId} />
    </div>
  );
}
