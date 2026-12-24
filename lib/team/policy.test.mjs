import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { signPass, verifyPass } from "./pass.ts";
import { can, canAssign, roomAccessFor, TEAM_ROLES } from "./policy.ts";

const { verifyTeamPass } = createRequire(import.meta.url)("../../scripts/y-ws/room-auth.js");

test("each role can do what the one below can, and more", () => {
  const actions = [
    "team.read", "team.update", "team.delete", "member.list", "member.manage", "invite.create",
    "room.add", "room.manage", "library.write", "audit.read", "integration.manage",
  ];
  const count = (role) => actions.filter((a) => can(role, a)).length;
  const counts = TEAM_ROLES.map(count);
  assert.deepEqual(counts, [...counts].sort((a, b) => b - a));
  assert.equal(can("admin", "team.delete"), false);
  assert.equal(can("guest", "member.list"), false);
});

test("settings narrow members but never admins", () => {
  const off = { membersCanInvite: false, membersCanAddRooms: false };
  assert.equal(can("member", "invite.create", off), false);
  assert.equal(can("member", "room.add", off), false);
  assert.equal(can("admin", "invite.create", off), true);
});

test("nobody hands out more than they hold", () => {
  assert.equal(canAssign("admin", "owner"), false);
  assert.equal(canAssign("admin", "admin"), false);
  assert.equal(canAssign("admin", "member"), true);
  assert.equal(canAssign("member", "admin"), false);
  assert.equal(canAssign("member", "guest"), true);
  assert.equal(canAssign("guest", "guest"), false);
});

test("room access is the larger of the default and the grant; guests need a grant", () => {
  assert.equal(roomAccessFor("member", "view", "edit"), "edit");
  assert.equal(roomAccessFor("member", "edit", "view"), "edit");
  assert.equal(roomAccessFor("member", "none", null), "none");
  assert.equal(roomAccessFor("guest", "edit", null), "none");
  assert.equal(roomAccessFor("guest", "edit", "view"), "view");
  assert.equal(roomAccessFor("admin", "none", null), "edit");
});

test("a pass works for its room and time only, and both servers agree", () => {
  const now = Date.now();
  const claims = { t: "t1", r: "room1", m: "m1", n: "Ada", a: "edit", i: now, e: now + 1000 };
  const pass = signPass(claims, "s");
  for (const verify of [verifyPass, verifyTeamPass]) {
    assert.deepEqual(verify("room1", pass, "s"), claims);
    assert.equal(verify("room2", pass, "s"), null);
    assert.equal(verify("room1", pass, "other"), null);
    assert.equal(verify("room1", signPass({ ...claims, e: now - 1 }, "s"), "s"), null);
    const forged = Buffer.from(JSON.stringify({ ...claims, m: "m2" })).toString("base64url");
    assert.equal(verify("room1", `${forged}.${pass.split(".")[1]}`, "s"), null);
    for (const bad of [null, "", "a", "a.b", `${pass}.x`]) assert.equal(verify("room1", bad, "s"), null);
  }
});
