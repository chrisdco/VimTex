import { generateText } from "ai";
import { appUrl, createModel } from "@/lib/ai-backend";
import { aiErrorDetail, formatAiError } from "@/lib/ai-errors";
import { AI_KEYS, BAD_AI_KEY, isUsableAiKey } from "@/lib/ai-providers";

export const runtime = "nodejs";

const TIMEOUT_MS = 20_000;

/**
 * "Test connection": one tiny question with the person's own key. It never
 * falls back to a shared key, and nothing from the note is sent.
 */
export async function POST(req: Request) {
  let body: { backend?: unknown; apiKey?: unknown };
  try {
    body = ((await req.json()) ?? {}) as typeof body;
  } catch {
    return Response.json({ error: "Invalid JSON body." }, { status: 400 });
  }
  const service = AI_KEYS.find((k) => k.backend === body.backend);
  const apiKey = typeof body.apiKey === "string" ? body.apiKey.trim() : "";
  if (!service || !apiKey) {
    return Response.json({ error: "Add a key first." }, { status: 400 });
  }
  if (!isUsableAiKey(apiKey)) {
    return Response.json({ error: BAD_AI_KEY }, { status: 400 });
  }
  const app = { appName: "VimTex", appUrl: appUrl() };
  try {
    await generateText({
      model: createModel(service.testModel, apiKey, app),
      prompt: "Reply with OK.",
      maxRetries: 0,
      abortSignal: AbortSignal.any([req.signal, AbortSignal.timeout(TIMEOUT_MS)]),
    });
    return Response.json({ ok: true });
  } catch (err) {
    const late = err instanceof Error && err.name === "TimeoutError";
    return Response.json(
      { error: late ? `${service.name} took too long to answer.` : formatAiError(aiErrorDetail(err), {
              modelLabel: service.name,
            }) },
      { status: 502 },
    );
  }
}
