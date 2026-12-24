"use client";

import type { ReactNode } from "react";
import { StreamingResponse } from "@/components/beui/agents/streaming-response";
import { ChatAnswer } from "@/components/chat/ChatAnswer";

type EnhancedStreamingReplyProps = {
  text: string;
  streaming?: boolean;
  copyText?: string;
  onRegenerate?: () => void;
  meta?: ReactNode;
  children?: ReactNode;
};

export function EnhancedStreamingReply({
  text,
  streaming = false,
  copyText,
  onRegenerate,
  meta,
  children,
}: EnhancedStreamingReplyProps) {
  const body = children ?? <ChatAnswer text={text} live={streaming} />;
  const resolvedCopy = copyText ?? text;

  return (
    <div className="w-full min-w-0">
      <StreamingResponse
        status={streaming ? "streaming" : "complete"}
        copyText={resolvedCopy}
        onRetry={onRegenerate}
        showActions={!streaming}
        announce={streaming}
      >
        {body}
      </StreamingResponse>
      {meta}
    </div>
  );
}
