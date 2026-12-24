import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Page not found · VimTex",
  robots: { index: false },
};

export default function NotFound() {
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-2 px-4 text-center text-ink">
      <p className="vt-brand">VimTex</p>
      <h1 className="text-lg font-semibold">There is no page here</h1>
      <p className="max-w-sm text-sm text-mute">
        The address may be mistyped. Notes live at links that contain{" "}
        <span className="font-mono text-ink">?room=</span>.
      </p>
      <div className="mt-4 flex flex-wrap justify-center gap-2">
        {/* Plain links: a full load gives the new note its own fresh start. */}
        {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
        <a className="vt-btn" href="/">
          Start a note
        </a>
        <a className="vt-btn" href="/welcome">
          What is VimTex?
        </a>
      </div>
    </main>
  );
}
