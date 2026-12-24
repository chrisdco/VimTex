import type { Metadata } from "next";
import { SignInPage } from "@/components/team/SignInPage";
import "../team/team.css";

export const metadata: Metadata = {
  title: "Sign in to a team — VimTex",
  robots: { index: false },
};

/** /sign-in#t=<team>&k=<token>. The part after # never reaches a server log. */
export default function Page() {
  return <SignInPage />;
}
