import type { AiBackendId } from "@/lib/ai-providers";

const OPENROUTER_KEY = "vimtex:ai:openrouterKey";
const OPENCODE_KEY = "vimtex:ai:opencodeKey";
const GEMINI_KEY = "vimtex:ai:geminiKey";
const GROQ_KEY = "vimtex:ai:groqKey";

export type AiKeyBackend = AiBackendId;

function storageKey(backend: AiKeyBackend): string {
  return {
    openrouter: OPENROUTER_KEY,
    opencode: OPENCODE_KEY,
    gemini: GEMINI_KEY,
    groq: GROQ_KEY,
  }[backend];
}

export function loadUserAiKey(backend: AiKeyBackend = "openrouter"): string {
  if (typeof window === "undefined") return "";
  try {
    return localStorage.getItem(storageKey(backend)) ?? "";
  } catch {
    return "";
  }
}

export function hasUserAiKey(backend: AiKeyBackend = "openrouter"): boolean {
  return loadUserAiKey(backend).trim().length > 0;
}

export function saveUserAiKey(
  key: string,
  backend: AiKeyBackend = "openrouter",
): void {
  try {
    const store = storageKey(backend);
    if (key.trim()) {
      localStorage.setItem(store, key.trim());
    } else {
      localStorage.removeItem(store);
    }
  } catch {
    // ignore
  }
}
