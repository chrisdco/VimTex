import type { Metadata } from "next";
import { TeamApp } from "@/components/team/TeamApp";
import "../team.css";

export const metadata: Metadata = {
  title: "Team — VimTex",
  robots: { index: false },
};

/** /team, or /team/<id>/<section>. Everything is read in the browser. */
export default async function TeamPage({ params }: { params: Promise<{ path?: string[] }> }) {
  const [teamId, section] = (await params).path ?? [];
  return <TeamApp teamId={teamId ?? null} section={section ?? null} />;
}
