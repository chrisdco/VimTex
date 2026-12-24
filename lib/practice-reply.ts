/**
 * Reads the reply to `/practice`: plain lines that start with "Problem 1:",
 * "Hint:" and "Answer:". Anything else gives null and is shown as an ordinary
 * message, so a badly formed reply is never lost or broken.
 */
export type PracticeProblem = {
  number: string;
  problem: string;
  hint: string;
  answer: string;
};

export type PracticeReply = { intro: string; problems: PracticeProblem[] };

const LABEL =
  /^[\s>#*_-]*(?:\d{1,2}[.)][\s*_]+)?(problem|hint|answer|solution)(?:\s+(\d{1,2}))?(?:[\s*_]*\([^)\n]*\))?[\s*_]*(?:([:.])[*_]*(?:\s+|$)|$)(.*)$/i;
const LABELS = ["problem 1:", "hint:", "answer:", "solution:"];

/** `**Hint: look at \(x\)**` leaves a lone `**` once its label is taken. */
function tidy(text: string): string {
  const stars = text.match(/\*\*/g)?.length ?? 0;
  return (stars % 2 ? text.replace(/\*\*\s*$/, "") : text)
    // The line drawn between two problems belongs to neither.
    .replace(/\n\s*(?:-{3,}|\*{3,})\s*$/, "")
    .trim();
}

/** The last line may be a label that is still arriving: `**Ans`. */
function holdHalfLabel(text: string): string {
  const start = text.lastIndexOf("\n") + 1;
  const word = text
    .slice(start)
    .replace(/[\s>#*_-]+/g, " ")
    .trim()
    .replace(/\d+/, "1")
    .toLowerCase();
  return word && LABELS.some((label) => label.startsWith(word) && label !== word)
    ? text.slice(0, start)
    : text;
}

export function parsePracticeReply(raw: string, live = false): PracticeReply | null {
  const problems: PracticeProblem[] = [];
  const intro: string[] = [];
  let add = (line: string) => void intro.push(line);

  for (const line of (live ? holdHalfLabel(raw) : raw).split(/\r?\n/)) {
    const label = line.match(LABEL);
    const kind = label?.[1]!.toLowerCase();
    const number = label?.[2];
    // "Problem" or "Answer" alone, with neither number nor colon, is a word.
    if (!label || (!number && !label[3]) || (kind === "problem" && !number)) {
      add(line);
      continue;
    }
    if (kind === "problem") {
      const next = { number: number!, problem: "", hint: "", answer: "" };
      problems.push(next);
      add = (more) => void (next.problem += `${more}\n`);
    } else {
      // Answers may also come together at the end, by number.
      const named = number && problems.find((problem) => problem.number === number);
      // "Hint 2" is the second hint of this problem, unless problem 2 lacks one.
      const own = kind !== "hint" || (named && !named.hint) || named === problems.at(-1);
      const to = number && own ? named : problems.at(-1);
      if (!to) return null;
      const field = kind === "hint" ? "hint" : "answer";
      add = (more) => void (to[field] += `${more}\n`);
    }
    add(label[4]!);
  }
  if (problems.length === 0) return null;
  for (const item of problems) {
    item.problem = tidy(item.problem);
    item.hint = tidy(item.hint);
    item.answer = tidy(item.answer);
  }
  if (!live && problems.some((item) => !item.problem || !item.answer)) return null;
  return { intro: intro.join("\n").trim(), problems };
}
