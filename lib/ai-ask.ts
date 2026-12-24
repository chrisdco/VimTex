/**
 * Ask the AI about a note that people keep typing in. Used by the chat hook
 * and by /edit-safety, so the tests run what the app runs.
 */
import { LiveAiEdit, type NoteTracker } from "./ai-live-edit.ts";
import { resolveAiTurn, type AiTurnMode, type AiTurnResult } from "./ai-turn.ts";

export async function askAboutNote<Reply extends { message: string }>(input: {
  note: { trackNote(): NoteTracker };
  /** Sends the request. Called at once, with the note text to ask about. */
  send: (before: string) => Promise<Reply>;
  signal: AbortSignal;
  mode: AiTurnMode;
  /** True when the note was cut to fit the request. */
  truncated?: boolean;
}): Promise<{
  reply: Reply;
  turn: AiTurnResult;
  /** The proposed edit, already following the note. Dispose it when unused. */
  live: LiveAiEdit | null;
}> {
  const tracker = input.note.trackNote();
  try {
    const reply = await input.send(tracker.before);
    if (input.signal.aborted) throw new DOMException("Aborted", "AbortError");
    const turn = resolveAiTurn({
      raw: reply.message ?? "",
      before: tracker.before,
      mode: input.mode,
      truncated: input.truncated,
    });
    if (turn.proposedAfter !== null) {
      return { reply, turn, live: new LiveAiEdit(tracker, turn.proposedAfter) };
    }
    tracker.stop();
    return { reply, turn, live: null };
  } catch (error) {
    tracker.stop();
    throw error;
  }
}
