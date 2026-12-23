"use client";

import type { SectionProps } from "../sections";
import { SectionHead } from "../ui";
import { DeleteTeam } from "./DeleteTeam";

export default function SettingsSection({ team, reload }: SectionProps) {
  return (
    <>
      <SectionHead title="Settings" intro={`Being built for ${team.name}.`} />
      <DeleteTeam team={team} reload={reload} />
    </>
  );
}
