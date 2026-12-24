import { streamText } from "ai";
import { aiErrorDetail, formatAiError } from "./ai-errors.ts";
import { formatAiErrorTrailer, formatAiUsageTrailer, normalizeAiUsage } from "./ai-usage.ts";

/**
 * The reply as plain text while it is written. The status is long sent when a
 * service refuses a key or stops half way, so the reason comes as a last line.
 */
export function aiReplyStream(
  request: Omit<Parameters<typeof streamText>[0], "onError">,
  names: { model: string; modelLabel: string },
): ReadableStream<Uint8Array> {
  let failure: { error: unknown } | null = null;
  const result = streamText({
    ...request,
    // The default prints the whole error, with what was asked, in the log.
    onError: ({ error }) => void (failure ??= { error }),
  } as Parameters<typeof streamText>[0]);
  const encoder = new TextEncoder();
  return new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (text: string) => controller.enqueue(encoder.encode(text));
      try {
        for await (const chunk of result.textStream) send(chunk);
        if (failure && !request.abortSignal?.aborted) {
          send(formatAiErrorTrailer(formatAiError(aiErrorDetail(failure.error), names)));
          return controller.close();
        }
        // Best-effort usage for shared + BYOK keys. Missing/failed usage
        // must never fail the reply.
        try {
          const usage = normalizeAiUsage(await result.usage);
          if (usage) send(formatAiUsageTrailer(usage));
        } catch {
          // ignore
        }
        controller.close();
      } catch (err) {
        controller.error(err);
      }
    },
  });
}
