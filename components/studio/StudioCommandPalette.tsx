"use client";

import { CommandPalette, EnhancedCommandPalette } from "@/components/lazy-dialogs";
import type { CommandPaletteProps } from "@/components/CommandPalette";
import { useStudioExperience } from "@/lib/use-studio-experience";

export function StudioCommandPalette(props: CommandPaletteProps) {
  const { isEnhanced } = useStudioExperience();
  if (isEnhanced) return <EnhancedCommandPalette {...props} />;
  return <CommandPalette {...props} />;
}
