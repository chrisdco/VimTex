import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileName } from "./export.ts";
import { levelOf, limit, PLANS, readableBytes } from "./plans.ts";
import { ZipWriter } from "./zip.ts";

test("limits are plain data, and a warning comes before the stop", () => {
  assert.equal(limit("free", "people"), 200);
  assert.equal(limit("self-hosted", "rooms"), null);
  assert.equal(levelOf(159, 200), "ok");
  assert.equal(levelOf(160, 200), "warning");
  assert.equal(levelOf(200, 200), "full");
  assert.equal(levelOf(9999, null), "ok");
  const keys = Object.keys(PLANS.free);
  for (const plan of Object.values(PLANS)) assert.deepEqual(Object.keys(plan), keys);
  assert.equal(readableBytes(2 * 1024 ** 3), "2 GB");
  assert.equal(readableBytes(1536), "1.5 KB");
});

test("a title becomes a safe file name", () => {
  assert.equal(fileName("../../etc/passwd"), "etc passwd");
  assert.equal(fileName('Proof: "a/b"?'), "Proof a b");
  assert.equal(fileName("..."), "Untitled");
  assert.equal(fileName("CON"), "CON_");
  assert.equal(fileName("Übung 3 数学"), "Übung 3 数学");
});

test("unzip reads what the zip writer makes", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vimtex-zip-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const zip = new ZipWriter();
  const at = new Date(2026, 5, 7, 8, 9, 10);
  zip.add("notes/Übung 数学.tex", "\\(x^2\\) é\n", at);
  zip.add("empty.md", "", at);
  zip.add("big.txt", "line\n".repeat(100_000), at);
  const file = path.join(dir, "a.zip");
  fs.writeFileSync(file, Buffer.from(await zip.finish().arrayBuffer()));
  assert.match(execFileSync("unzip", ["-t", file], { encoding: "utf8" }), /No errors detected/);
  execFileSync("unzip", ["-q", file, "-d", dir], { env: { ...process.env, LC_ALL: "C.UTF-8" } });
  assert.equal(fs.readFileSync(path.join(dir, "notes", "Übung 数学.tex"), "utf8"), "\\(x^2\\) é\n");
  assert.equal(fs.readFileSync(path.join(dir, "empty.md"), "utf8"), "");
  assert.equal(fs.statSync(path.join(dir, "big.txt")).size, 500_000);
  assert.equal(fs.statSync(path.join(dir, "big.txt")).mtime.getFullYear(), 2026);
});
