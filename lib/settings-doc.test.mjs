import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

const root = path.join(import.meta.dirname, "..");
const READ = /(?:process\.env|\benv)(?:\.|\[")([A-Z][A-Z0-9_]+)/g;
/** Bindings to other parts of the Worker, and what the framework sets. */
const NOT_SETTINGS = new Set(["ROOM", "TEAM", "AI_RATE_LIMITER", "TEAM_RATE_LIMITER", "ROOM_RATE_LIMITER", "VISITOR_RATE_LIMITER", "JOIN_RATE_LIMITER", "NEXT_RUNTIME"]);

function* sources(place) {
  if (fs.statSync(place).isFile()) return yield place;
  for (const name of fs.readdirSync(place)) {
    if (name.startsWith(".") || name === "node_modules" || name === "test" || name.startsWith("smoke-")) continue;
    const child = path.join(place, name);
    if (fs.statSync(child).isDirectory()) yield* sources(child);
    else if (/\.(ts|tsx|js|mjs)$/.test(name) && !/\.test\.|\.d\.ts$/.test(name)) yield child;
  }
}

test("docs/SETTINGS.md lists every setting the code reads, and no others", () => {
  const read = new Set();
  const places = ["app", "components", "lib", "scripts", "workers", "server.mjs", "next.config.ts", "instrumentation.ts"];
  for (const place of places) {
    for (const file of sources(path.join(root, place))) {
      for (const [, name] of fs.readFileSync(file, "utf8").matchAll(READ)) {
        if (!NOT_SETTINGS.has(name)) read.add(name);
      }
    }
  }
  const rows = fs.readFileSync(path.join(root, "docs/SETTINGS.md"), "utf8").match(/^\| `.*$/gm);
  const listed = rows.flatMap((row) => row.split("|")[1].match(/[A-Z][A-Z0-9_]+/g));
  assert.equal(new Set(listed).size, listed.length, "a setting is listed twice");
  assert.deepEqual([...listed].sort(), [...read].sort());
});
