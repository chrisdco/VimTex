/**
 * What one assistant reply does to the note. Pure, so the chat hook and the
 * evals in /evals run the same code.
 */
import { earliestEditMarkerIndex, parseAssistantReply } from "./ai-chat.ts";
import { applyAiPatch, type AppliedAiPatchHunk } from "./ai-patch.ts";
import type { AiChatMode } from "./ai-room-prefs.ts";

/** What parseAssistantReply says when the reply held only an edit block. */
const EDIT_ONLY_MESSAGE = "Updated the note.";

export type AiTurnMode = AiChatMode | "coach";

export type AiTurnResult = {
  /** Chat text, edit block removed. */
  message: string;
  /** The whole note after the edit, or null when nothing is proposed. */
  proposedAfter: string | null;
  kind: "document" | "patch";
  hunks?: AppliedAiPatchHunk[];
  /** Changes left out because their FIND did not match exactly once. */
  skipped: number;
  /** Why a proposed edit was not used. */
  error: string | null;
};

export function resolveAiTurn(input: {
  raw: string;
  /** Note text from before the request. */
  before: string;
  mode: AiTurnMode;
  /** True when the note was cut to fit the request. */
  truncated?: boolean;
}): AiTurnResult {
  const parsed = parseAssistantReply(input.raw);
  const result: AiTurnResult = {
    message: parsed.message,
    proposedAfter: null,
    kind: "document",
    skipped: 0,
    error: null,
  };
  // Coach / Ask / Plan: never propose or attach note mutations.
  if (input.mode !== "edit") {
    return parsed.message === EDIT_ONLY_MESSAGE
      ? { ...result, message: "I did not change the note. Switch to Edit to apply changes." }
      : result;
  }

  if (parsed.patch) {
    const applied = applyAiPatch(input.before, parsed.patch);
    if (!applied.ok) return refused(result, applied.error);
    return {
      ...result,
      proposedAfter: applied.after,
      kind: "patch",
      hunks: applied.hunks,
      skipped: applied.hunks.filter((hunk) => !hunk.applied).length,
    };
  }
  // Markers left in the chat text mean the edit block never ended.
  const marker = earliestEditMarkerIndex(parsed.message);
  if (parsed.documentEdit === null && marker !== -1) {
    const said = parsed.message.slice(0, marker).trim();
    return refused(
      { ...result, message: said || EDIT_ONLY_MESSAGE },
      "the reply was cut off before the edit was finished",
    );
  }
  if (parsed.documentEdit !== null && input.truncated) {
    // Accepting this would delete the part the model never saw.
    return refused(result, "the note is too long to replace in one go");
  }
  return { ...result, proposedAfter: parsed.documentEdit };
}

function refused(result: AiTurnResult, error: string): AiTurnResult {
  const message =
    result.message === EDIT_ONLY_MESSAGE
      ? "Could not apply the proposed edit."
      : result.message;
  return { ...result, message, error };
}
