/**
 * Judge answers yourself, one at a time. The graders' verdict is not shown,
 * because seeing it first would sway you.
 */
import { createInterface } from "node:readline";
import { shortDiff } from "./lib/diff.mjs";
import { loadLabels, saveLabels } from "./lib/labels.mjs";
import { agreement, gradeRun, loadRun } from "./lib/runs.mjs";

const name = process.argv[2];
if (!name) {
  console.error("Which run?  npm run eval:label -- evals/runs/<name>.json");
  process.exit(1);
}
const { run, items } = gradeRun(loadRun(name));
const labels = loadLabels(run.name);
const left = items.filter((item) => !labels[item.key]);
console.log(`${items.length - left.length} of ${items.length} already labelled.`);

const input = createInterface({ input: process.stdin, output: process.stdout });
const lines = input[Symbol.asyncIterator]();
async function ask(question) {
  input.setPrompt(question);
  input.prompt();
  const { value, done } = await lines.next();
  return done ? "q" : value.trim();
}

for (const [i, item] of left.entries()) {
  const { testCase, answer, after } = item;
  console.log(`\n${"─".repeat(60)}\n${i + 1} of ${left.length}   ${testCase.id}   (${testCase.mode} mode)`);
  console.log(`\nAsked: ${testCase.instruction}`);
  if (testCase.why) console.log(`Watch for: ${testCase.why}`);
  if (after === testCase.note) {
    console.log(`\nThe note (${testCase.note.length} letters) did not change:\n${testCase.note.slice(0, 1200)}`);
  } else {
    console.log("\nChange to the note:");
    for (const { mark, text } of shortDiff(testCase.note, after)) console.log(`${mark} ${text}`);
  }
  if (item.turn?.error) console.log(`\nThe app could not use the edit: ${item.turn.error}`);
  console.log(`\nReply:\n${item.turn?.message ?? answer.error ?? "(empty)"}\n`);
  let key = "";
  while (!/^[pfsq]$/.test(key)) key = (await ask("p = pass, f = fail, s = skip, q = stop: ")).toLowerCase();
  if (key === "q") break;
  if (key === "s") continue;
  const note = key === "f" ? await ask("What is wrong? ") : "";
  labels[item.key] = { human: key === "p" ? "pass" : "fail", ...(note ? { note } : {}) };
  saveLabels(run.name, labels);
}
input.close();

const result = agreement(items, labels);
console.log(`\nThe graders agree with you on ${result.agree} of ${result.labelled}.`);
if (result.missed.length) console.log(`You failed these, the graders passed them: ${result.missed.join(", ")}`);
if (result.tooStrict.length) console.log(`You passed these, the graders failed them: ${result.tooStrict.join(", ")}`);
