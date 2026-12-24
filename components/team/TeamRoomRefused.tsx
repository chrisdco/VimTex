"use client";

import Link from "next/link";
import { roomHref } from "@/lib/collab";
import type { TeamRefusal } from "@/lib/use-room-gate";

const WORDS: Record<TeamRefusal, { title: string; text: string }> = {
  "signed-out": {
    title: "Sign in to your team",
    text: "This room belongs to a team, and this browser is not signed in to it. Sign in, then open the room again. Text you typed here that was not sent stays in this browser until then.",
  },
  "no-access": {
    title: "This room is not open to you",
    text: "Your access was taken away, or the room has left the team. Someone who manages the team can let you in.",
  },
  link: {
    title: "This room belongs to a team",
    text: "A link does not open it, or the link you have was replaced. If you are in the team, open it as a member. If not, ask for a new link.",
  },
};

/** Shown instead of the editor when a team does not let this browser in. */
export function TeamRoomRefused({
  roomId,
  teamId,
  reason,
  onRetry,
}: {
  roomId: string;
  teamId: string;
  reason: TeamRefusal;
  onRetry: () => void;
}) {
  const { title, text } = WORDS[reason];
  return (
    <main className="flex h-dvh flex-col items-center justify-center gap-2 px-4 text-center text-ink">
      <p className="vt-brand">VimTex</p>
      <h1 className="text-lg font-semibold">{title}</h1>
      <p className="max-w-sm text-sm text-mute">{text}</p>
      <div className="mt-4 flex flex-wrap justify-center gap-2">
        {reason === "link" ? (
          // A full load, so the editor starts again with the team's pass.
          <a className="vt-btn" href={roomHref(roomId, teamId)}>
            Open as a member
          </a>
        ) : (
          <>
            <Link className="vt-btn" href={`/team/${teamId}`}>
              {reason === "signed-out" ? "Go to the team" : "Team rooms"}
            </Link>
            <button type="button" className="vt-btn" onClick={onRetry}>
              Try again
            </button>
          </>
        )}
      </div>
    </main>
  );
}
