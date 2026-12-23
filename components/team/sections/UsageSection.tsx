"use client";

import type { SectionProps } from "../sections";
import { SectionHead } from "../ui";

export default function UsageSection({ team }: SectionProps) {
  return <SectionHead title="Usage" intro={`Being built for ${team.name}.`} />;
}
