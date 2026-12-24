/** Without ROOM_SECRET the Node server signs with a random secret of its own. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import test from "node:test";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vimtex-secret-"));
delete process.env.ROOM_SECRET;
process.env.ROOM_DATA_DIR = path.join(dir, "rooms");
const file = createRequire(import.meta.url).resolve("../scripts/y-ws/room-auth.js");
const { getRoomSecret, verifyTeamPass } = createRequire(import.meta.url)(file);
const { signPass } = await import("./team/pass.ts");
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));

const inNewProcess = (data) =>
  execFileSync(process.execPath, ["-p", `require(${JSON.stringify(file)}).getRoomSecret()`], {
    env: { ...process.env, ROOM_DATA_DIR: data },
    encoding: "utf8",
  }).trim();

test("the secret is random for each server and outlives a restart", () => {
  const secret = getRoomSecret();
  assert.ok(secret.length >= 43);
  assert.equal(inNewProcess(process.env.ROOM_DATA_DIR), secret);
  assert.notEqual(inNewProcess(path.join(dir, "other")), secret);
  const saved = path.join(process.env.ROOM_DATA_DIR, "server-secret");
  assert.equal(fs.statSync(saved).mode & 0o077, 0, "only its owner can read it");
});

test("a pass is only good when this server signed it", () => {
  const claims = { t: "t", r: "room", m: "m", n: "n", a: "edit", i: 1, e: Date.now() + 60_000 };
  assert.equal(verifyTeamPass("room", signPass(claims, "vimtex-dev-room-secret")), null);
  assert.ok(verifyTeamPass("room", signPass(claims, getRoomSecret())));
});

test("ROOM_SECRET wins when it is set", () => {
  process.env.ROOM_SECRET = " mine ";
  assert.equal(getRoomSecret(), "mine");
  delete process.env.ROOM_SECRET;
});
