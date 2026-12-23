/** Grade saved answers. Free: nothing leaves this computer. */
import { mkdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { htmlReport } from "./lib/html-report.mjs";
import { loadLabels } from "./lib/labels.mjs";
import { gradeRun, loadRun } from "./lib/runs.mjs";
import { textReport } from "./lib/text-report.mjs";

const names = process.argv.slice(2);
if (names.length === 0) names.push("hand-good");
if (names.length > 2) {
  console.error("Give one run, or two to compare.");
  process.exit(1);
}

let runs;
try {
  runs = names.map((name) => gradeRun(loadRun(name)));
} catch (err) {
  console.error(err.message);
  process.exit(1);
}
console.log(textReport(runs, loadLabels));

const file = new URL("./out/report.html", import.meta.url);
mkdirSync(new URL("./out/", import.meta.url), { recursive: true });
writeFileSync(file, htmlReport(runs, loadLabels));
console.log(`\nOpen in a browser: ${fileURLToPath(file)}`);

// The correct hand-written answers must all pass, or the harness is broken.
if (names.length === 1 && names[0] === "hand-good" && runs[0].items.some((i) => i.verdict !== "pass")) {
  process.exitCode = 1;
}
