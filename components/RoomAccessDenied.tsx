"use client";

import { KeptText } from "@/components/KeptText";

type RoomAccessDeniedProps = {
  roomId: string;
  /** Nobody has made a room with this id. */
  noSuchRoom?: boolean;
};

/**
 * Shown when guest ACL is on but the URL has neither edit nor view capability.
 */
export function RoomAccessDenied({ roomId, noSuchRoom }: RoomAccessDeniedProps) {
  return (
    <div className="flex min-h-dvh flex-col items-center justify-center gap-2 px-4 py-8 text-center text-ink">
      <p className="vt-brand">VimTex</p>
      <h1 className="text-lg font-semibold">
        {noSuchRoom ? "There is no room at this address" : "This link is missing its key"}
      </h1>
      <p className="max-w-sm text-sm text-mute">
        {noSuchRoom
          ? "It may have been mistyped, or removed after its time ran out."
          : "The end of a room link, after the # sign, is what lets you in. Ask the person who shared it to send the whole link again."}
      </p>
      <p className="mt-2 font-mono text-xs text-mute">{roomId}</p>
      <button
        type="button"
        className="vt-btn mt-4"
        onClick={() => {
          // Full load so Studio/Forge remount on a clean `/` (new room + edit).
          window.location.assign("/");
        }}
      >
        Start a new room
      </button>
      <KeptText roomId={roomId} roomGone />
    </div>
  );
}
