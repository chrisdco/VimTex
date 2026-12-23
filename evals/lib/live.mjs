/** Sends cases to a real model through the app's own /api/chat handler. */
import { CASES } from "../cases/index.mjs";
import { chatRequestFor } from "./request.mjs";

/** One case from each group in turn, so a small run still covers every group. */
export function pickCases(max, cases = CASES) {
  const groups = Map.groupBy ? Map.groupBy(cases, (c) => c.group) : groupBy(cases);
  const picked = [];
  for (let round = 0; picked.length < Math.min(max, cases.length); round += 1) {
    for (const group of groups.values()) {
      if (group[round] && picked.length < max) picked.push(group[round]);
    }
  }
  return picked;
}

function groupBy(cases) {
  const out = new Map();
  for (const c of cases) out.set(c.group, [...(out.get(c.group) ?? []), c]);
  return out;
}

/**
 * Lets at most `max` requests leave the process. The AI library retries by
 * itself, so counting cases alone would not cap what is spent.
 */
export function capFetch(max) {
  const real = globalThis.fetch;
  const state = { sent: 0, restore: () => (globalThis.fetch = real) };
  globalThis.fetch = (...args) => {
    if (state.sent >= max) {
      return Promise.reject(new Error(`call limit of ${max} reached`));
    }
    state.sent += 1;
    return real(...args);
  };
  return state;
}

export async function runLive({ cases, model, apiKey, max, timeoutMs = 90_000, save, log = () => {} }) {
  const { POST } = await import("@/app/api/chat/route");
  const cap = capFetch(max);
  const answers = [];
  let failedInARow = 0;
  try {
    for (const testCase of cases) {
      if (cap.sent >= max) break;
      const started = performance.now();
      const answer = { caseId: testCase.id, reply: "" };
      try {
        const res = await POST(
          new Request("http://localhost/api/chat", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ ...chatRequestFor(testCase), model, apiKey }),
            signal: AbortSignal.timeout(timeoutMs),
          }),
        );
        const data = res.status === 499 ? { error: "timed out" } : await res.json();
        if (data.error) answer.error = String(data.error);
        else {
          answer.reply = data.message;
          if (data.usage) answer.usage = data.usage;
        }
      } catch (err) {
        answer.error = err instanceof Error ? err.message : String(err);
      }
      answer.latencyMs = Math.round(performance.now() - started);
      // A key can be echoed back in an error. Never write it to disk.
      if (answer.error) answer.error = answer.error.replaceAll(apiKey, "[key]");
      answers.push(answer);
      // Save after every call, so stopping half way loses nothing.
      save?.(answers);
      log(`${testCase.id}: ${answer.error ? `error: ${answer.error}` : `${answer.latencyMs} ms`}`);
      failedInARow = answer.error ? failedInARow + 1 : 0;
      if (failedInARow === 3) {
        log("Stopped: three errors in a row.");
        break;
      }
    }
  } finally {
    cap.restore();
  }
  return { answers, sent: cap.sent };
}
