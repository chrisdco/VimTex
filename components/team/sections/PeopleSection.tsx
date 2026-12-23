"use client";

import type { SectionProps } from "../sections";
import { SectionHead } from "../ui";

export default function PeopleSection({ team }: SectionProps) {
  return <SectionHead title="People" intro={`Being built for ${team.name}.`} />;
}
