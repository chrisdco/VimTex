/** The report for the terminal. */
import {
  agreement,
  byFailureType,
  compareRuns,
  countVerdicts,
  likelyRange,
  timing,
} from "./runs.mjs";

export const HAND_NOTICE =
  "These answers were written by hand to test the graders. This is not a model's score.";

export const percent = (x) => `${Math.round(x * 100)}%`;
export const seconds = (ms) => `${(ms / 1000).toFixed(1)} s`;

/** One sentence on how the run went. Percentages only for a real model. */
export function headline({ run, items }) {
  const { pass, fail, unsure } = countVerdicts(items);
  const parts = [`${pass} of ${items.length} passed`, `${fail} failed`];
  if (unsure) parts.push(`${unsure} need a person to look`);
  return parts.join(", ") + (run.source === "hand" ? " (hand-written)" : "");
}

export function sampleNote({ run, items }) {
  if (run.source === "hand") return HAND_NOTICE;
  const { pass, unsure } = countVerdicts(items);
  const decided = items.length - unsure;
  const range = likelyRange(pass, decided);
  if (!range) return "Nothing was graded.";
  return `With ${decided} graded answers, the real pass rate on cases like these could be anywhere from ${percent(range[0])} to ${percent(range[1])}.`;
}

export function costLine({ items }) {
  const t = timing(items);
  const out = [];
  if (t.middleMs !== null) out.push(`middle wait ${seconds(t.middleMs)}, slowest ${seconds(t.slowestMs)}`);
  if (t.inputTokens !== null) out.push(`${t.inputTokens.toLocaleString("en")} tokens in, ${t.outputTokens.toLocaleString("en")} out`);
  return out.join("; ");
}

export function agreementLine(items, labels) {
  const a = agreement(items, labels);
  if (a.labelled === 0) return "No answers labelled by hand yet, so nobody has checked the graders on this run.";
  return `The graders agree with your labels on ${a.agree} of ${a.labelled}. They passed ${a.missed.length} that you failed, and failed ${a.tooStrict.length} that you passed.`;
}

function runText(graded, labels) {
  const { run, items, unknown } = graded;
  const lines = [`${run.name}${run.model ? `  (${run.model})` : ""}`, `  ${headline(graded)}`, `  ${sampleNote(graded)}`];
  const cost = costLine(graded);
  if (cost) lines.push(`  ${cost}`);
  if (run.source === "model") lines.push(`  ${agreementLine(items, labels)}`);
  if (unknown.length) lines.push(`  Skipped ${unknown.length} answers to cases that no longer exist.`);
  for (const { type, meaning, items: failed } of byFailureType(items)) {
    if (failed.length === 0) continue;
    lines.push("", `  ${meaning}: ${failed.length}`);
    for (const item of failed) {
      const why = item.findings.find((f) => f.type === type && !f.unsure).why;
      lines.push(`    ${item.testCase.id}  ${why.replace(/\s+/g, " ").slice(0, 110)}`);
    }
  }
  const unsure = items.filter((i) => i.verdict === "unsure");
  if (unsure.length) {
    lines.push("", `  Look at these yourself: ${unsure.length}`);
    for (const item of unsure) lines.push(`    ${item.testCase.id}  ${item.findings[0].why}`);
  }
  return lines;
}

export function textReport(runs, labelsFor) {
  const lines = runs.flatMap((graded, i) => [...(i ? ["", "─".repeat(60)] : []), ...runText(graded, labelsFor(graded.run.name))]);
  if (runs.length === 2) {
    const c = compareRuns(runs[0], runs[1]);
    const share = (r) => `${r.passed}/${r.total}`;
    lines.push("", "─".repeat(60), `From ${runs[0].run.name} to ${runs[1].run.name}, on the ${c.rows.length} cases in both`);
    lines.push(`  ${c.better.length} better, ${c.worse.length} worse, ${c.same.length} the same`);
    if (c.promptChanged) lines.push("  The prompts or cases changed between these runs.");
    for (const [word, rows] of [["better", c.better], ["worse", c.worse]]) {
      for (const r of rows) lines.push(`    ${word}  ${r.testCase.id}  ${share(r.before)} → ${share(r.after)}`);
    }
  }
  return lines.join("\n");
}
