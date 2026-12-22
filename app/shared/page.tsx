import type { Metadata } from "next";
import { AppRoot } from "@/components/shells/AppRoot";

const title = "VimTex — shared room";
const description =
  "Collaborative Vim + LaTeX scratchpad. This shared room is live — join to edit together in real time.";

export const metadata: Metadata = {
  title,
  description,
  // Room links are private-by-URL; keep them out of search results.
  robots: { index: false },
  openGraph: { title, description },
  twitter: { title, description },
};

/** `/?room=…` is rewritten here (next.config.ts); the browser URL is unchanged. */
export default function SharedRoomPage() {
  return <AppRoot />;
}
