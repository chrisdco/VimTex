import assert from "node:assert/strict";
import test from "node:test";
import { PASS_HEADER, PASS_TTL_MS } from "./contract.ts";
import { passHeaders, passProblem, setRoomPass, TeamRoomPass } from "./room-pass.ts";

function counting(answer = {}) {
  let asked = 0;
  const pass = new TeamRoomPass("t1", "room", async () => {
    asked += 1;
    return { pass: `p${asked}`, access: "edit", expiresAt: 0, ...answer };
  });
  return { pass, asked: () => asked };
}

test("a pass is reused until shortly before it runs out", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 1_000_000 });
  const { pass, asked } = counting();
  assert.equal(await pass.get(), "p1");
  t.mock.timers.setTime(1_000_000 + PASS_TTL_MS / 2);
  assert.equal(await pass.get(), "p1");
  // The server's own expiry time is not used: the clocks may differ.
  t.mock.timers.setTime(1_000_000 + PASS_TTL_MS - 30_000);
  assert.equal(await pass.get(), "p2");
  assert.equal(asked(), 2);
});

test("asking at the same time makes one request", async () => {
  const { pass, asked } = counting();
  assert.deepEqual(await Promise.all([pass.get(), pass.renew(), pass.get()]), ["p1", "p1", "p1"]);
  assert.equal(asked(), 1);
});

test("after a refusal the old pass is not handed out again", async () => {
  let refuse = false;
  const pass = new TeamRoomPass("t1", "room", async () => {
    if (refuse) throw Object.assign(new Error("no"), { status: 404 });
    return { pass: "p", access: "view", expiresAt: 0 };
  });
  await pass.get();
  assert.equal(pass.access, "view");
  refuse = true;
  await assert.rejects(pass.renew());
  await assert.rejects(pass.get());
});

test("only an unreachable team is worth trying again", () => {
  assert.equal(passProblem({ status: 401 }), "signed-out");
  assert.equal(passProblem({ status: 404 }), "no-access");
  assert.equal(passProblem({ status: 403 }), "no-access");
  assert.equal(passProblem({ status: 500 }), "unreachable");
  assert.equal(passProblem(new TypeError("Failed to fetch")), "unreachable");
});

test("a room opened by link carries no pass header", async () => {
  assert.equal(await passHeaders("room"), null);
  setRoomPass("room", counting().pass);
  assert.deepEqual(await passHeaders("room"), { [PASS_HEADER]: "p1" });
  setRoomPass("room", null);
  assert.equal(await passHeaders("room"), null);
});
