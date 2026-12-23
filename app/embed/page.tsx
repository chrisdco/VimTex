import type { Metadata } from "next";
import { EmbedView } from "@/components/connect/EmbedView";
import "@/app/connect.css";

export const metadata: Metadata = {
  title: "VimTex note",
  description: "Read-only live view of a shared VimTex note.",
  robots: { index: false },
};

/** The only page other sites may frame; see `headers` in next.config.ts. */
export default function EmbedPage() {
  return <EmbedView />;
}
