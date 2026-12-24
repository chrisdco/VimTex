"use client";

import "@/app/team/connections.css";
import type { SectionProps } from "../sections";
import { SectionHead } from "../ui";
import { AiTools } from "../connections/AiTools";
import { Tokens } from "../connections/Tokens";
import { Webhooks } from "../connections/Webhooks";

const DOCS = "https://github.com/chrisdco/VimTex/blob/main/docs/teams/api.md";

export default function ConnectionsSection({ team, reload }: SectionProps) {
  return (
    <>
      <SectionHead
        title="Connections"
        intro="How other programs reach this team. Owners and admins manage this page, and every change is in the activity log."
      >
        <a className="vt-team-btn" href={DOCS} target="_blank" rel="noreferrer">
          API guide
        </a>
      </SectionHead>
      <Tokens team={team} reload={reload} />
      <Webhooks teamId={team.id} />
      <AiTools team={team} reload={reload} />
    </>
  );
}
