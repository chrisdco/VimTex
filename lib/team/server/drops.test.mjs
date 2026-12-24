import assert from "node:assert/strict";
import test from "node:test";
import { openTeamDb } from "./node.ts";
import { addMember, dropFromRooms } from "./members.ts";
import { createContext, runTeamJobs } from "./service.ts";

test("a room that can't be reached is told later, and a full batch is split", async () => {
  let now = 1_000_000;
  let down = true;
  let wake = null;
  const told = [];
  const ctx = createContext({
    teamId: "t1",
    sql: openTeamDb(":memory:"),
    secret: "s",
    now: () => now,
    wakeAt: (at) => (wake = at),
    rooms: {
      async dropMember(roomId) {
        if (down && roomId === "room7") throw new Error("unreachable");
        told.push(roomId);
        return true;
      },
    },
  });
  const bo = addMember(ctx, "Bo", "member");
  for (let i = 0; i < 100; i += 1) {
    ctx.sql.run(`INSERT INTO room_opens (room_id, member_id, at) VALUES (?, ?, ?)`, `room${i}`, bo.id, now);
  }
  await dropFromRooms(ctx, bo.id);
  assert.ok(told.length <= 40);
  for (let i = 0; i < 5; i += 1) {
    now = wake;
    await runTeamJobs(ctx);
  }
  assert.equal(new Set(told).size, 99);
  down = false;
  now = wake;
  await runTeamJobs(ctx);
  assert.equal(new Set(told).size, 100);
  assert.equal(told.length, 100);
  assert.equal(ctx.sql.all(`SELECT * FROM pending_drops`).length, 0);
});
