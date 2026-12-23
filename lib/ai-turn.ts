/**
 * What one assistant reply does to the note. Pure, so the chat hook and the
 * evals in /evals run the same code.
 */
import { parseAssistantReply } from "./ai-chat.ts";
import { applyAiPatch, type AppliedAiPatchHunk } from "./ai-patch.ts";
import type { AiChatMode } from "./ai-room-prefs.ts";

export type AiTurnMode = AiChatMode | "coach";

export type AiTurnResult = {
  /** Chat text, edit block removed. */
  message: string;
  /** The whole note after the edit, or null when nothing is proposed. */
  proposedAfter: string | null;
  kind: "document" | "patch";
  hunks?: AppliedAiPatchHunk[];
  /** Why a proposed edit was not used. */
  error: string | null;
};

export function resolveAiTurn(input: {
  raw: string;
  /** Note text from before the request. */
  before: string;
  mode: AiTurnMode;
}): AiTurnResult {
  const parsed = parseAssistantReply(input.raw);
  const result: AiTurnResult = {
    message: parsed.message,
    proposedAfter: null,
    kind: "document",
    error: null,
  };
  // Coach / Ask / Plan: never propose or attach note mutations.
  if (input.mode !== "edit") return result;

  if (parsed.patch) {
    const applied = applyAiPatch(input.before, parsed.patch);
    if (!applied.ok) return { ...result, error: applied.error };
    return {
      ...result,
      proposedAfter: applied.after,
      kind: "patch",
      hunks: applied.hunks,
    };
  }
  return { ...result, proposedAfter: parsed.documentEdit };
}
