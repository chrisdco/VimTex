"use client";

import type { SectionProps } from "../sections";
import { SectionHead } from "../ui";

export default function LibrarySection({ team }: SectionProps) {
  return <SectionHead title="Library" intro={`Being built for ${team.name}.`} />;
}
