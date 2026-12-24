"use client";

import { ThinkingShimmer } from "@/components/beui/agents/loading-states/thinking-shimmer";

type EnhancedThinkingProps = {
  /** What is being done, when a command says. */
  label?: string | null;
};

export function EnhancedThinking({ label }: EnhancedThinkingProps) {
  return (
    <ThinkingShimmer className="text-xs text-mute">
      {label ?? "Vimothy is reading your note…"}
    </ThinkingShimmer>
  );
}
