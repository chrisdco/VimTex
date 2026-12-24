import Link from "next/link";

/** Shown instead of a new room on a server that makes rooms only inside a team. */
export function RoomsNeedTeam() {
  return (
    <main className="flex h-dvh flex-col items-center justify-center gap-2 px-4 text-center text-ink">
      <p className="vt-brand">VimTex</p>
      <h1 className="text-lg font-semibold">New rooms are made in a team here</h1>
      <p className="max-w-sm text-sm text-mute">
        Open your team and choose New room. If you were given a link to a room, open that link.
      </p>
      <Link className="vt-btn mt-4" href="/team">
        Your teams
      </Link>
    </main>
  );
}
