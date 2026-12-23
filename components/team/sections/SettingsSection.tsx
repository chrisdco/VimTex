"use client";

import type { SectionProps } from "../sections";
import { SectionHead } from "../ui";

export default function SettingsSection({ team }: SectionProps) {
  return <SectionHead title="Settings" intro={`Being built for ${team.name}.`} />;
}
