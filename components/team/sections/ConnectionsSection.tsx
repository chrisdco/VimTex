"use client";

import type { SectionProps } from "../sections";
import { SectionHead } from "../ui";

export default function ConnectionsSection({ team }: SectionProps) {
  return <SectionHead title="Connections" intro={`Being built for ${team.name}.`} />;
}
