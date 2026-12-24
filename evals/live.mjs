/**
 * Ask a real model. Costs money or uses up a free limit, so it needs a key,
 * a model name and --yes. Everything else in this folder is free.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { CASES, caseById } from "./cases/index.mjs";
import { pickCases, runLive } from "./lib/live.mjs";
import { chatRequestFor, systemPromptFor } from "./lib/request.mjs";
import { promptHash } from "./lib/runs.mjs";

const { values: args } = parseArgs({
  options: {
    model: { type: "string" },
    max: { type: "string", default: "11" },
    repeat: { type: "string", default: "1" },
    case: { type: "string", multiple: true },
    name: { type: "string" },
    yes: { type: "boolean", default: false },
    "dry-run": { type: "boolean", default: false },
  },
});

function stop(message) {
  console.error(message);
  process.exit(1);
}

const HARD_LIMIT = 250;
const max = Number(args.max);
const repeat = Number(args.repeat);
if (!Number.isInteger(max) || max < 1 || max > HARD_LIMIT) stop(`--max must be 1 to ${HARD_LIMIT}.`);
if (!Number.isInteger(repeat) || repeat < 1) stop("--repeat must be 1 or more.");

const missing = (args.case ?? []).filter((id) => !caseById.has(id));
if (missing.length) stop(`No such case: ${missing.join(", ")}`);
const pool = args.case ? args.case.map((id) => caseById.get(id)) : CASES;
const once = pickCases(Math.ceil(max / repeat), pool);
const cases = Array.from({ length: repeat }, () => once).flat().slice(0, max);

const letters = cases.reduce(
  (sum, c) => sum + systemPromptFor(c).length + chatRequestFor(c).instruction.length,
  0,
);
console.log(`${cases.length} calls, about ${Math.ceil(letters / 4).toLocaleString("en")} tokens going out (a rough guess: 4 letters each).`);

if (args["dry-run"]) {
  for (const c of cases) console.log(`  ${c.id}  (${c.mode})`);
  console.log("Dry run: nothing was sent.");
  process.exit(0);
}
const apiKey = process.env.VIMTEX_EVAL_KEY?.trim();
if (!apiKey) stop("No key. Set VIMTEX_EVAL_KEY to your own OpenRouter or OpenCode key. Nothing was sent.");
if (!args.model) stop("Say which model: --model <id from the app's model picker>. Nothing was sent.");
if (!args.yes) stop("Add --yes to send these calls. Nothing was sent.");

const startedAt = new Date().toISOString();
const name = (args.name ?? `${args.model}-${startedAt.slice(0, 16)}`).replace(/[^a-zA-Z0-9._-]+/g, "-");
const file = new URL(`./runs/${name}.json`, import.meta.url);
mkdirSync(new URL("./runs/", import.meta.url), { recursive: true });
const save = (answers) =>
  writeFileSync(
    file,
    JSON.stringify({ name, source: "model", model: args.model, startedAt, promptHash: promptHash(), answers }, null, 2),
  );

const { sent } = await runLive({ cases, model: args.model, apiKey, max, save, log: console.log });
console.log(`\nSent ${sent} requests. Saved to evals/runs/${name}.json`);
console.log(`See the report:  npm run eval -- evals/runs/${name}.json`);
