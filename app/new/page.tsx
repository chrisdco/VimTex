import type { Metadata } from "next";
import { NewNoteConfirm } from "@/components/connect/NewNoteConfirm";
import "@/app/connect.css";

export const metadata: Metadata = {
  title: "Open in VimTex",
  description: "Start a shared VimTex note from text in a link.",
  robots: { index: false },
};

export default function NewNotePage() {
  return <NewNoteConfirm />;
}
