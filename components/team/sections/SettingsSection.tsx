"use client";

import type { SectionProps } from "../sections";
import { SectionHead } from "../ui";
import { SsoSettings } from "./SsoSettings";

export default function SettingsSection({ team }: SectionProps) {
  return (
    <>
      <SectionHead title="Settings" intro={`Being built for ${team.name}.`} />
      <SsoSettings team={team} />
    </>
  );
}
