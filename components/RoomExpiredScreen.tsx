"use client";

import { KeptText } from "@/components/KeptText";

type RoomExpiredBannerProps = {
  roomId?: string | null;
  expiresAt?: number | null;
};

export function RoomExpiredScreen({ roomId, expiresAt }: RoomExpiredBannerProps) {
  return (
    <div className="flex min-h-dvh flex-col items-center justify-center gap-2 px-4 py-8 text-center text-ink">
      <p className="vt-brand">VimTex</p>
      <h1 className="text-lg font-semibold">This room has expired</h1>
      <p className="max-w-sm text-sm text-mute">
        Its time limit ran out
        {expiresAt ? ` on ${new Date(expiresAt).toLocaleString()}` : ""}. Start
        a new room to keep writing.
      </p>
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
