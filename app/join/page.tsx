import type { Metadata } from "next";
import { JoinPage } from "@/components/team/JoinPage";
import "../team/team.css";

export const metadata: Metadata = {
  title: "Join a team — VimTex",
  robots: { index: false },
};

/** /join#t=<team>&k=<token>. The part after # never reaches a server log. */
export default function Page() {
  return <JoinPage />;
}
