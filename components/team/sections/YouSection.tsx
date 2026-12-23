"use client";

import type { SectionProps } from "../sections";
import { SectionHead } from "../ui";

export default function YouSection({ team }: SectionProps) {
  return <SectionHead title="You" intro={`Being built for ${team.name}.`} />;
}
