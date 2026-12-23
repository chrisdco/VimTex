/**
 * A run is a set of saved answers:
 *   { name, source: "hand" | "model", model?, startedAt?, promptHash?,
 *     answers: [{ caseId, reply, error?, latencyMs?, usage?, mistake? }] }
 * Grades are never saved. They are worked out again each time, so a better
 * grader can be used on old answers for free.
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { bad } from "../answers/bad.mjs";
import { good } from "../answers/good.mjs";
import { CASES, caseById } from "../cases/index.mjs";
import { FAILURE_TYPES, grade, verdict } from "./graders.mjs";
import { chatRequestFor, systemPromptFor } from "./request.mjs";

export const BUILT_IN = {
  "hand-good": () => ({
    name: "hand-good",
    source: "hand",
    answers: Object.entries(good).map(([caseId, reply]) => ({ caseId, reply })),
  }),
  "hand-bad": () => ({
    name: "hand-bad",
    source: "hand",
    answers: bad.map(({ caseId, reply, mistake }) => ({ caseId, reply, mistake })),
  }),
};

export function loadRun(nameOrFile) {
  if (BUILT_IN[nameOrFile]) return BUILT_IN[nameOrFile]();
  if (!existsSync(nameOrFile)) {
    throw new Error(`No run called ${nameOrFile}. Use hand-good, hand-bad or a file in evals/runs.`);
  }
  const run = JSON.parse(readFileSync(nameOrFile, "utf8"));
  if (!Array.isArray(run.answers)) throw new Error(`${nameOrFile} has no answers.`);
  // Only the two sets above are hand-written; anything loaded says what it is.
  return { ...run, source: run.source === "hand" ? "hand" : "model" };
}

/** Changes when a case, a prompt or a limit changes. */
export function promptHash() {
  const all = CASES.map((c) => [c.id, chatRequestFor(c), systemPromptFor(c)]);
  return createHash("sha256").update(JSON.stringify(all)).digest("hex").slice(0, 10);
}

/** Grade every answer in a run. */
export function gradeRun(run) {
  const seen = new Map();
  const items = [];
  const unknown = [];
  for (const answer of run.answers) {
    const testCase = caseById.get(answer.caseId);
    if (!testCase) {
      unknown.push(answer.caseId);
      continue;
    }
    const attempt = (seen.get(answer.caseId) ?? 0) + 1;
    seen.set(answer.caseId, attempt);
    const graded = answer.error
      ? { turn: null, after: testCase.note, findings: [{ type: "call", why: answer.error }] }
      : grade(testCase, answer.reply);
    items.push({
      key: `${answer.caseId}#${attempt}`,
      testCase,
      answer,
      ...graded,
      verdict: verdict(graded.findings),
    });
  }
  return { run, items, unknown };
}

export function countVerdicts(items) {
  const counts = { pass: 0, fail: 0, unsure: 0 };
  for (const item of items) counts[item.verdict] += 1;
  return counts;
}

/** Failed answers under each failure type. One answer can be under several. */
export function byFailureType(items) {
  return Object.entries(FAILURE_TYPES).map(([type, meaning]) => ({
    type,
    meaning,
    items: items.filter((item) => item.findings.some((f) => f.type === type && !f.unsure)),
  }));
}

/** 95% Wilson range for a pass rate: how far off a small sample can be. */
export function likelyRange(passed, total) {
  if (total === 0) return null;
  const z = 1.96;
  const p = passed / total;
  const middle = p + (z * z) / (2 * total);
  const spread = z * Math.sqrt((p * (1 - p)) / total + (z * z) / (4 * total * total));
  const scale = 1 + (z * z) / total;
  return [Math.max(0, (middle - spread) / scale), Math.min(1, (middle + spread) / scale)];
}

export function timing(items) {
  const times = items
    .map((i) => i.answer.latencyMs)
    .filter((t) => typeof t === "number")
    .sort((a, b) => a - b);
  const usage = items.map((i) => i.answer.usage).filter(Boolean);
  const total = (field) => usage.reduce((sum, u) => sum + (u[field] ?? 0), 0);
  return {
    middleMs: times.length ? times[Math.floor((times.length - 1) / 2)] : null,
    slowestMs: times.at(-1) ?? null,
    inputTokens: usage.length ? total("inputTokens") : null,
    outputTokens: usage.length ? total("outputTokens") : null,
  };
}

/** Same case in two runs, by share of answers that passed. Unsure ones are left out. */
export function compareRuns(a, b) {
  const tally = (items) => {
    const out = new Map();
    for (const { testCase, verdict: v } of items) {
      if (v === "unsure") continue;
      const row = out.get(testCase.id) ?? { passed: 0, total: 0 };
      row.total += 1;
      if (v === "pass") row.passed += 1;
      out.set(testCase.id, row);
    }
    return out;
  };
  const left = tally(a.items);
  const right = tally(b.items);
  const rows = CASES.filter((c) => left.has(c.id) && right.has(c.id)).map((testCase) => {
    const before = left.get(testCase.id);
    const after = right.get(testCase.id);
    const change = Math.sign(after.passed / after.total - before.passed / before.total);
    return { testCase, before, after, change };
  });
  return {
    rows,
    better: rows.filter((r) => r.change > 0),
    worse: rows.filter((r) => r.change < 0),
    same: rows.filter((r) => r.change === 0),
    onlyInOne: new Set([...left.keys(), ...right.keys()]).size - rows.length,
    promptChanged: Boolean(
      a.run.promptHash && b.run.promptHash && a.run.promptHash !== b.run.promptHash,
    ),
  };
}

/** How often the graders agree with a person. `labels` is { "case#1": {human} }. */
export function agreement(items, labels) {
  const out = { labelled: 0, agree: 0, missed: [], tooStrict: [] };
  for (const item of items) {
    const human = labels[item.key]?.human;
    if (!human || item.verdict === "unsure") continue;
    out.labelled += 1;
    if (human === item.verdict) out.agree += 1;
    else (human === "fail" ? out.missed : out.tooStrict).push(item.key);
  }
  return out;
}
