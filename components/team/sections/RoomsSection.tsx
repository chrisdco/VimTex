"use client";

import type { SectionProps } from "../sections";
import { SectionHead } from "../ui";

export default function RoomsSection({ team }: SectionProps) {
  return <SectionHead title="Rooms" intro={`Being built for ${team.name}.`} />;
}
