/** The report as one HTML file with no scripts and nothing to download. */
import { shortDiff } from "./diff.mjs";
import { byFailureType, compareRuns, countVerdicts } from "./runs.mjs";
import { HAND_NOTICE, agreementLine, costLine, headline, sampleNote } from "./text-report.mjs";

/** Notes and replies are untrusted text: everything goes through here. */
export const esc = (value) =>
  String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

const STYLE = `
:root{color-scheme:light dark;--bg:#faf9f6;--ink:#23211d;--soft:#68635a;--line:#dcd7cc;--card:#fff;--bad:#a8321f;--good:#1f6b45;--odd:#7a5600;--add:#e3f2e8;--del:#fbe6e1}
@media(prefers-color-scheme:dark){:root{--bg:#171614;--ink:#ece8df;--soft:#a8a296;--line:#38352f;--card:#1f1e1b;--bad:#ff9c88;--good:#7fd0a3;--odd:#e8bf62;--add:#1c3527;--del:#42231d}}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.55 system-ui,sans-serif}
main{max-width:860px;margin:0 auto;padding:40px 20px 80px}
h1{font-size:28px;line-height:1.2;margin:0 0 8px;text-wrap:balance}
h2{font-size:21px;margin:48px 0 4px;overflow-wrap:anywhere}
h3{font-size:16px;margin:28px 0 8px;display:flex;gap:10px;justify-content:space-between;align-items:baseline}
h3 span{color:var(--soft);font-weight:400;font-variant-numeric:tabular-nums}
p{margin:6px 0;max-width:68ch}.soft{color:var(--soft)}
.big{font-size:18px}.notice{border:1px solid var(--odd);color:var(--odd);border-radius:8px;padding:10px 14px;margin:14px 0}
.bar{display:flex;height:12px;border-radius:6px;overflow:hidden;gap:2px;margin:14px 0 6px}
.bar i{display:block;min-width:4px}.bar .pass{background:var(--good)}.bar .fail{background:var(--bad)}.bar .unsure{background:var(--odd)}
details{border:1px solid var(--line);border-radius:8px;background:var(--card);margin:8px 0}
summary{cursor:pointer;padding:10px 14px;overflow-wrap:anywhere}
summary:focus-visible,.scroll:focus-visible{outline:3px solid var(--ink);outline-offset:2px;border-radius:8px}
summary b{font-weight:600}summary span{display:block;color:var(--soft);font-size:14px}
.in{padding:0 14px 14px}.in h4{font-size:14px;margin:14px 0 4px;color:var(--soft);font-weight:600}
pre{margin:0;font:13px/1.5 ui-monospace,monospace;white-space:pre-wrap;overflow-wrap:anywhere;border:1px solid var(--line);border-radius:6px;padding:8px 10px;max-height:420px;overflow:auto}
pre .a{background:var(--add);display:block}pre .d{background:var(--del);display:block}pre .s{display:block}
ul{margin:4px 0;padding-left:20px}li{overflow-wrap:anywhere}
.scroll{overflow-x:auto}table{border-collapse:collapse;width:100%;font-size:15px}
th,td{text-align:left;padding:7px 10px 7px 0;border-bottom:1px solid var(--line);vertical-align:top}
td.n,th.n{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}
.worse{color:var(--bad)}.better{color:var(--good)}
`;

function answerCard(item, open = false) {
  const { testCase, answer, after, findings, turn } = item;
  const diff = after === testCase.note ? null : shortDiff(testCase.note, after);
  const cls = { "+": "a", "-": "d" };
  const diffHtml = diff
    ? `<pre tabindex="0">${diff.map((l) => `<span class="${cls[l.mark] ?? "s"}">${esc(`${l.mark} ${l.text}`)}</span>`).join("")}</pre>`
    : `<p class="soft">The note did not change.</p>`;
  return `<details${open ? " open" : ""}><summary><b>${esc(testCase.id)}</b><span>${esc(answer.mistake ? `Planted mistake: ${answer.mistake}` : findings[0]?.why ?? "")}</span></summary><div class="in">
<h4>What was asked, in ${esc(testCase.mode)} mode</h4><p>${esc(testCase.instruction)}</p>
${testCase.why ? `<h4>What makes it tricky</h4><p>${esc(testCase.why)}</p>` : ""}
${findings.length ? `<h4>What the graders said</h4><ul>${findings.map((f) => `<li>${f.unsure ? "Not sure: " : ""}${esc(f.why)}</li>`).join("")}</ul>` : ""}
<h4>What happened to the note</h4>${diffHtml}
<h4>What the chat said</h4><p>${esc(turn?.message ?? answer.error ?? "Nothing.")}</p>
<h4>The answer exactly as it came</h4><pre tabindex="0">${esc(answer.reply || "(empty)")}</pre>
</div></details>`;
}

function runSection(graded, labels) {
  const { run, items } = graded;
  const counts = countVerdicts(items);
  const bar = ["pass", "fail", "unsure"]
    .filter((v) => counts[v])
    .map((v) => `<i class="${v}" style="flex:${counts[v]}"></i>`)
    .join("");
  const groups = byFailureType(items)
    .filter((g) => g.items.length)
    .map((g) => `<h3>${esc(g.meaning)} <span>${g.items.length}</span></h3>${g.items.map((i) => answerCard(i)).join("")}`)
    .join("");
  const unsure = items.filter((i) => i.verdict === "unsure");
  const passed = items.filter((i) => i.verdict === "pass");
  const cost = costLine(graded);
  return `<section><h2>${esc(run.name)}</h2>
${run.model ? `<p class="soft">Model: ${esc(run.model)}${run.startedAt ? `, ${esc(run.startedAt.slice(0, 10))}` : ""}</p>` : ""}
<p class="big">${esc(headline(graded))}</p>
<div class="bar" aria-hidden="true">${bar}</div>
${run.source === "hand" ? `<p class="notice">${esc(sampleNote(graded))}</p>` : `<p>${esc(sampleNote(graded))}</p><p>${esc(agreementLine(items, labels))}</p>`}
${cost ? `<p class="soft">${esc(cost)}</p>` : ""}
${groups}
${unsure.length ? `<h3>Look at these yourself <span>${unsure.length}</span></h3>${unsure.map((i) => answerCard(i)).join("")}` : ""}
${passed.length ? `<h3>Passed <span>${passed.length}</span></h3><details><summary>${esc(passed.map((i) => i.testCase.id).slice(0, 3).join(", "))}${passed.length > 3 ? ` and ${passed.length - 3} more` : ""}</summary><div class="in">${passed.map((i) => answerCard(i)).join("")}</div></details>` : ""}
</section>`;
}

function compareSection(a, b) {
  const c = compareRuns(a, b);
  const share = (r) => `${r.passed} of ${r.total}`;
  const types = byFailureType(a.items).map((g, i) => ({ ...g, other: byFailureType(b.items)[i].items.length }));
  const row = (r, word) => `<tr><td>${esc(r.testCase.id)}</td><td class="n">${share(r.before)}</td><td class="n">${share(r.after)}</td><td class="${word}">${word}</td></tr>`;
  const head = `<th class="n">${esc(a.run.name)}</th><th class="n">${esc(b.run.name)}</th>`;
  const hand = [a, b].some((r) => r.run.source === "hand");
  return `<section><h2>What changed</h2>
${hand ? `<p class="notice">${esc(HAND_NOTICE)}</p>` : ""}
<p class="big">${c.better.length} better, ${c.worse.length} worse, ${c.same.length} the same, on the ${c.rows.length} cases in both runs.</p>
${c.promptChanged ? `<p class="notice">The prompts or cases changed between these two runs.</p>` : ""}
<div class="scroll" tabindex="0" role="region" aria-label="Failures by type"><table><thead><tr><th>Answers that failed because</th>${head}</tr></thead><tbody>
${types.filter((t) => t.items.length || t.other).map((t) => `<tr><td>${esc(t.meaning)}</td><td class="n">${t.items.length}</td><td class="n">${t.other}</td></tr>`).join("")}</tbody></table></div>
${c.better.length + c.worse.length ? `<h3>Cases that moved</h3><div class="scroll" tabindex="0" role="region" aria-label="Cases that moved"><table><thead><tr><th>Case, answers passed</th>${head}<th></th></tr></thead><tbody>${c.worse.map((r) => row(r, "worse")).join("")}${c.better.map((r) => row(r, "better")).join("")}</tbody></table></div>` : ""}
</section>`;
}

export function htmlReport(runs, labelsFor) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<title>VimTex assistant checks</title><style>${STYLE}</style></head><body><main>
<h1>VimTex assistant checks</h1>
<p class="soft">Each answer goes through the app's own code, then code checks what happened to the note. An answer with two mistakes is listed twice.</p>
${runs.length === 2 ? compareSection(runs[0], runs[1]) : ""}
${runs.map((r) => runSection(r, labelsFor(r.run.name))).join("")}
</main></body></html>`;
}
