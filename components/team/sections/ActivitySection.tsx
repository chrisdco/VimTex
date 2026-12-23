"use client";

import type { SectionProps } from "../sections";
import { SectionHead } from "../ui";

export default function ActivitySection({ team }: SectionProps) {
  return <SectionHead title="Activity" intro={`Being built for ${team.name}.`} />;
}
