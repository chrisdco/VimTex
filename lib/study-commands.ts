/** `/practice` and `/simpler`: study help in the chat that never edits the note. */

/** Starts the instruction, so a retry or a regenerate stays chat only. */
export const STUDY_PREFIX = "[study]";

export const PRACTICE_INSTRUCTION = [
  STUDY_PREFIX,
  "Write 2 or 3 short practice problems on what is on the page: the selection if there is one, otherwise the whole note.",
  "Easiest first. Use only ideas the note contains, with new numbers or examples. Work out each answer before you write it.",
  "Reply with nothing but this, as plain lines, repeated for each problem:",
  "",
  "Problem 1: <the problem>",
  "Hint: <one sentence that helps without giving the answer away>",
  "Answer: <the answer with its main steps>",
  "",
  "If the page has too little on it to practise, say so in one sentence instead.",
  "Never change the note.",
].join("\n");

export const SIMPLER_INSTRUCTION = [
  STUDY_PREFIX,
  "Say the selected part again in plainer words (with no selection, the part around the caret).",
  "Use short sentences and everyday words, and say what each symbol stands for. At most 120 words.",
  "Then a line starting with \"Example:\" and one tiny worked example with small numbers.",
  "Never change the note.",
].join("\n");

export function isStudyInstruction(instruction: string): boolean {
  return instruction.trimStart().startsWith(STUDY_PREFIX);
}
