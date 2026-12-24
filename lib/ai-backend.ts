import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import { createOpenRouter } from "@openrouter/ai-sdk-provider";
import type { LanguageModel } from "ai";
import { backendForModel, upstreamModelId } from "./ai-providers.ts";


export const OPENCODE_ZEN_BASE_URL = "https://opencode.ai/zen/v1";

/** Fixed addresses: a key is only ever sent to the service it belongs to. */
const BASE_URLS = {
  opencode: OPENCODE_ZEN_BASE_URL,
  gemini: "https://generativelanguage.googleapis.com/v1beta/openai",
  groq: "https://api.groq.com/openai/v1",
};

function createOpenRouterModel(
  modelId: string,
  apiKey: string,
  opts: { appName: string; appUrl: string },
): LanguageModel {
  const provider = createOpenRouter({
    apiKey,
    appName: opts.appName,
    appUrl: opts.appUrl,
  });
  return provider.chat(modelId);
}

export function createModel(
  modelId: string,
  apiKey: string,
  app: { appName: string; appUrl: string },
): LanguageModel {
  const backend = backendForModel(modelId);
  if (backend === "openrouter") return createOpenRouterModel(modelId, apiKey, app);
  return createOpenAICompatible({
    name: backend,
    apiKey,
    baseURL: BASE_URLS[backend],
  }).chatModel(upstreamModelId(modelId));
}

export function appUrl(): string {
  if (process.env.NEXT_PUBLIC_APP_URL) {
    return process.env.NEXT_PUBLIC_APP_URL.replace(/\/$/, "");
  }
  if (process.env.VERCEL_URL) {
    return `https://${process.env.VERCEL_URL}`;
  }
  return "https://vimtex.local";
}
