/**
 * Turns a case into the same request the chat panel sends, using the app's own
 * code to pack the note, the selection and the prompt.
 */
import { buildAuxiliaryAiContext } from "@/lib/ai-aux-context";
import { buildSystemPrompt } from "@/lib/ai-chat";
import {
  extractSurroundingLines,
  lineNumberAt,
  packAiChatContext,
} from "@/lib/ai-chat-context";
import { findSpan } from "./spans.mjs";

/** What the browser would put in the body of POST /api/chat (no key). */
export function chatRequestFor(testCase) {
  const text = testCase.note;
  const [from, to] = testCase.select
    ? findSpan(text, testCase.select)
    : [text.length, text.length];
  const packed = packAiChatContext({
    text,
    caretOffset: to,
    selection: text.slice(from, to),
    surrounding: extractSurroundingLines(text, from, to),
    caret: {
      offset: to,
      line: lineNumberAt(text, to),
      column: to - (text.lastIndexOf("\n", to - 1) + 1) + 1,
    },
    includeSelectionContext: true,
    includeAuxiliaryContext: true,
    ...buildAuxiliaryAiContext(text),
  });
  return {
    instruction: testCase.instruction,
    ...packed,
    ...(testCase.mode === "edit" ? {} : { mode: testCase.mode }),
  };
}

/** The system prompt the server builds from that request. */
export function systemPromptFor(testCase) {
  const request = chatRequestFor(testCase);
  return buildSystemPrompt({
    ...request,
    ask: testCase.mode === "ask",
    plan: testCase.mode === "plan",
  });
}
