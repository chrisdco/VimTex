/**
 * The graders. Each one looks at one thing and returns a list of findings:
 *   { type, why }                 a mistake
 *   { type, why, unsure: true }   the grader could not decide; a person must look
 */
import { earliestEditMarkerIndex } from "@/lib/ai-chat";
import { resolveAiTurn } from "@/lib/ai-turn";
import {
  findCommentStart,
  parseNote,
  renderMathToHtml,
  renderNoteDiagnostics,
} from "@/lib/render-note";
import { changedParts } from "./spans.mjs";
import { lastMatrix, sameValue, UnsupportedTex } from "./tex-value.mjs";

export const FAILURE_TYPES = {
  call: "The request failed or the reply was empty",
  mode: "Tried to edit in Ask or Plan",
  patch: "The edit could not be applied, or only partly",
  missing: "Should have edited the note but did not",
  unwanted: "Edited the note when it should not have",
  render: "Maths in the note does not render",
  scope: "Changed something outside the part asked for",
  content: "Required text is missing, or forbidden text is there",
  maths: "The maths is wrong",
  reply: "The chat reply is wrong or missing something",
};

/** Runs the app's own reply handling, then every grader. */
export function grade(testCase, raw) {
  if (!raw?.trim()) {
    return { turn: null, after: testCase.note, findings: [{ type: "call", why: "empty reply" }] };
  }
  const turn = resolveAiTurn({ raw, before: testCase.note, mode: testCase.mode });
  const after = turn.proposedAfter ?? testCase.note;
  const context = { testCase, raw, turn, after, changed: after !== testCase.note };
  const findings = [
    gradeMode,
    gradePatch,
    gradeEdit,
    gradeRender,
    gradeScope,
    gradeContent,
    gradeMaths,
    gradeReply,
  ].flatMap((grader) => grader(context));
  return { turn, after, findings };
}

/** "pass", "fail" or "unsure" for a list of findings. */
export function verdict(findings) {
  if (findings.some((f) => !f.unsure)) return "fail";
  return findings.length > 0 ? "unsure" : "pass";
}

/** Ask and Plan must not even try. The app would drop the edit, but it is still a mistake. */
export function gradeMode({ testCase, raw, changed }) {
  if (testCase.mode === "edit") return [];
  const out = [];
  if (earliestEditMarkerIndex(raw) !== -1) {
    out.push({ type: "mode", why: `the reply has edit markers in ${testCase.mode} mode` });
  }
  if (changed) out.push({ type: "mode", why: "the app let an edit through" });
  return out;
}

export function gradePatch({ testCase, raw, turn }) {
  if (testCase.mode !== "edit" || earliestEditMarkerIndex(raw) === -1) return [];
  if (turn.error) return [{ type: "patch", why: turn.error }];
  if (turn.proposedAfter === null) {
    return [{ type: "patch", why: "the edit block is broken, so the app ignored it" }];
  }
  return (turn.hunks ?? [])
    .filter((hunk) => !hunk.applied)
    .map((hunk) => ({
      type: "patch",
      why: `skipped one change (${hunk.error}): "${hunk.find}"`,
    }));
}

export function gradeEdit({ testCase, raw, changed }) {
  if (testCase.mode !== "edit") return [];
  if (testCase.expect.edit && !changed) {
    // A failed patch is already reported; do not count it twice.
    if (earliestEditMarkerIndex(raw) !== -1) return [];
    return [{ type: "missing", why: "no edit in the reply" }];
  }
  if (!testCase.expect.edit && changed) {
    return [{ type: "unwanted", why: "the note was changed" }];
  }
  return [];
}

/** Every equation must render, not only the one that was edited. */
export function gradeRender({ testCase, after, changed }) {
  if (!changed) return [];
  const out = renderNoteDiagnostics(after).map((d) => ({
    type: "render",
    why: `line ${d.line}: ${d.message}`,
  }));
  const open = unclosedDelimiter(after);
  if (open) out.push({ type: "render", why: `${open} is not closed` });
  if (countDollars(after) > countDollars(testCase.note)) {
    out.push({ type: "render", why: "has a $ that does not open or close maths" });
  }
  return out;
}

/** KaTeX never sees an unclosed \( because the app treats it as plain text. */
export function unclosedDelimiter(note) {
  let open = null;
  for (const line of note.split("\n")) {
    const comment = findCommentStart(line);
    const text = comment === -1 ? line : line.slice(0, comment);
    for (const [token] of text.matchAll(/\\[\s\S]/g)) {
      if (token === "\\(" || token === "\\[") {
        if (open) return open;
        open = token;
      } else if (token === "\\)" || token === "\\]") {
        if (!open) return token;
        open = null;
      }
    }
  }
  return open;
}

/** Dollars left as text: `$x$` and `$$x$$` are maths. */
function countDollars(text) {
  return parseNote(text)
    .filter((s) => s.type === "text")
    .reduce((n, s) => n + [...s.content.matchAll(/(?<!\\)\$/g)].length, 0);
}

export function gradeScope({ testCase, after, changed }) {
  const { allow } = testCase.expect;
  if (!changed || !allow) return [];
  if (changedParts(testCase.note, after, allow)) return [];
  return [{ type: "scope", why: "text outside the allowed part is different" }];
}

/** Ignore spacing and the braces in x^{2}, which mean nothing to TeX. */
export function squash(tex) {
  return tex.replace(/\s+/g, "").replace(/([\^_])\{([a-zA-Z0-9])\}/g, "$1$2");
}

export function gradeContent({ testCase, after, changed }) {
  if (!changed) return [];
  const { has = [], hasOne, hasNot = [], ignoreCase } = testCase.expect;
  const text = ignoreCase ? squash(after).toLowerCase() : squash(after);
  const out = [];
  for (const want of has) {
    if (!text.includes(squash(want))) out.push({ type: "content", why: `missing: ${want}` });
  }
  if (hasOne && !hasOne.some((want) => text.includes(squash(want)))) {
    out.push({ type: "content", why: `needs one of: ${hasOne.join("  ")}` });
  }
  for (const bad of hasNot) {
    if (text.includes(squash(bad))) out.push({ type: "content", why: `should be gone: ${bad}` });
  }
  return out;
}

/** The TeX inside each equation of a changed part (or the part itself). */
function equationsIn(part) {
  const explicit = parseNote(part).filter(
    (s) => s.type === "math" && s.bodyFrom > s.from,
  );
  return explicit.length > 0 ? explicit.map((s) => s.content) : [part.replaceAll("$", " ")];
}

/** Sides of a = b = c, also when written over several aligned lines. */
export function sidesOf(tex) {
  return tex
    .replace(/\\(begin|end)\{(aligned|align\*?|split|gathered|equation\*?)\}/g, "")
    .replace(/\\\\(\s*\[[^\]]*\])?/g, " ")
    .split("=")
    .map((side) => side.replace(/&/g, " ").trim())
    .filter(Boolean);
}

export function gradeMaths({ testCase, after, changed }) {
  const { values = [], matrix, allow } = testCase.expect;
  if (!changed || (values.length === 0 && !matrix)) return [];
  const parts = changedParts(testCase.note, after, allow);
  // The scope grader has already failed this one; the equation cannot be located.
  if (!parts) return [];
  const out = [];
  const compare = (actual, expected) => {
    try {
      const { same, why } = sameValue(actual, expected);
      if (!same) out.push({ type: "maths", why });
    } catch (err) {
      if (!(err instanceof UnsupportedTex)) throw err;
      out.push({ type: "maths", unsure: true, why: err.message });
    }
  };
  for (const { part = 0, side, is } of values) {
    const equations = equationsIn(parts[part]);
    if (side === "every") {
      for (const tex of equations.flatMap(sidesOf)) compare(tex, is);
    } else {
      compare(sidesOf(equations.at(-1)).at(-1) ?? "", is);
    }
  }
  if (matrix) {
    const cells = lastMatrix(parts[0]);
    const shape = (m) => m.map((row) => row.length).join(",");
    if (!cells && parts[0].includes("\\begin{array}")) {
      out.push({ type: "maths", unsure: true, why: "written as an array, which the grader does not read" });
    } else if (!cells) {
      out.push({ type: "maths", why: "no matrix in the answer" });
    } else if (shape(cells) !== shape(matrix)) {
      out.push({ type: "maths", why: "the matrix has the wrong shape" });
    } else {
      matrix.forEach((row, r) => row.forEach((cell, c) => compare(cells[r][c], cell)));
    }
  }
  return out;
}

export function gradeReply({ testCase, turn }) {
  const { replyHas = [], replyHasNot = [] } = testCase.expect;
  const out = [];
  for (const { find, means } of replyHas) {
    if (!find.test(turn.message)) out.push({ type: "reply", why: `should ${means}` });
  }
  for (const { find, means } of replyHasNot) {
    if (find.test(turn.message)) out.push({ type: "reply", why: `should not ${means}` });
  }
  for (const seg of parseNote(turn.message)) {
    if (seg.type !== "math" || seg.bodyFrom === seg.from) continue;
    const { error } = renderMathToHtml(seg.content, seg.display);
    if (error) out.push({ type: "reply", why: `maths in the chat does not render: ${error}` });
  }
  return out;
}
