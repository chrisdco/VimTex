/** The whole team API over the real Node server parts: SQLite, room files, cookies. */
import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import test from "node:test";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vimtex-team-"));
process.env.ROOM_DATA_DIR = path.join(dir, "rooms");
process.env.TEAM_CREATE_PER_MINUTE = "1000";
const { teamRequest } = await import("./node.ts");
const require = createRequire(import.meta.url);
const { upsertRoomMeta, readRoomMeta } = require("../../../scripts/y-ws/room-meta.js");
const { authorizeSnapshotRead, authorizeSnapshotWrite } = require("../../../scripts/y-ws/snapshot-access.js");
const { createEditSecret, createViewToken, teamPassAccess } = require("../../../scripts/y-ws/room-auth.js");
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));

/** One browser: keeps the cookie it is given. */
function browser() {
  let cookie = "";
  return async function call(method, url, body, headers = { "x-vimtex-team": "1" }) {
    const res = await teamRequest(
      new Request(`http://app.test/api/teams${url}`, {
        method,
        headers: { ...headers, ...(cookie ? { cookie } : {}) },
        ...(body ? { body: JSON.stringify(body) } : {}),
      }),
      url.split("?")[0].split("/").filter(Boolean),
    );
    const set = res.headers.get("set-cookie");
    if (set) cookie = set.split(";")[0];
    return { status: res.status, set, ...(await res.json()) };
  };
}

async function newTeam() {
  const ada = browser();
  const team = await ada("POST", "", { name: "Lab", myName: "Ada" });
  assert.equal(team.status, 201);
  const join = async (role, name) => {
    const invite = await ada("POST", `/${team.id}/invites`, { role });
    const call = browser();
    const joined = await call("POST", `/${team.id}/join`, { token: invite.token, name });
    assert.equal(joined.status, 201);
    return { call, id: joined.member.id, token: invite.token };
  };
  return { ada, id: team.id, me: team.me, join };
}

let n = 0;
function newRoom() {
  const id = `room${(n += 1)}${Date.now()}`;
  const edit = createEditSecret();
  upsertRoomMeta(id, { editSecret: edit });
  return { id, edit, view: createViewToken(id) };
}

test("a session cookie is hidden from scripts and stays with its team", async () => {
  const ada = browser();
  const team = await ada("POST", "", { name: "Lab", myName: "Ada" });
  assert.match(team.set, /HttpOnly/);
  assert.match(team.set, new RegExp(`Path=/api/teams/${team.id};`));
  assert.equal((await ada("GET", `/${team.id}`)).me.role, "owner");
  assert.equal((await browser()("GET", `/${team.id}`)).status, 401);
  const other = await newTeam();
  assert.equal((await ada("GET", `/${other.id}`)).status, 401);
});

test("changes need the team header and a known origin", async () => {
  const { ada, id } = await newTeam();
  assert.equal((await ada("PATCH", `/${id}`, { name: "X" }, {})).status, 403);
  const headers = { "x-vimtex-team": "1", origin: "https://evil.test", host: "app.test" };
  assert.equal((await ada("PATCH", `/${id}`, { name: "X" }, headers)).status, 403);
});

test("an invite works as often as it says, then stops", async () => {
  const { ada, id, join } = await newTeam();
  const bo = await join("member", "Bo");
  assert.equal((await browser()("POST", `/${id}/join`, { token: bo.token, name: "Eve" })).status, 404);
  assert.equal((await ada("POST", `/${id}/invites`, { role: "admin", maxUses: 5 })).status, 400);
  assert.equal((await bo.call("POST", `/${id}/invites`, { role: "admin" })).status, 403);
  await ada("PATCH", `/${id}`, { settings: { membersCanInvite: false } });
  assert.equal((await bo.call("POST", `/${id}/invites`, { role: "guest" })).status, 403);
});

test("a team always keeps an owner, and admins can't touch owners", async () => {
  const { ada, id, me, join } = await newTeam();
  const cy = await join("admin", "Cy");
  assert.equal((await ada("DELETE", `/${id}/members/${me.id}`)).status, 409);
  assert.equal((await ada("PATCH", `/${id}/members/${me.id}`, { role: "member" })).status, 409);
  assert.equal((await cy.call("DELETE", `/${id}/members/${me.id}`)).status, 403);
  assert.equal((await cy.call("PATCH", `/${id}/members/${cy.id}`, { role: "owner" })).status, 403);
  await ada("PATCH", `/${id}/members/${cy.id}`, { role: "owner" });
  assert.equal((await ada("DELETE", `/${id}/members/${me.id}`)).status, 200);
  assert.equal((await ada("GET", `/${id}`)).status, 401);
});

test("a room moved into a team opens with a pass, and its old links stop", async () => {
  const { ada, id, join } = await newTeam();
  const room = newRoom();
  assert.equal((await ada("POST", `/${id}/rooms`, { roomId: room.id, edit: "wrong", title: "P" })).status, 403);
  assert.equal((await ada("POST", `/${id}/rooms`, { roomId: room.id, edit: room.edit, title: "Proof" })).status, 201);
  assert.equal(authorizeSnapshotWrite(room.id, { edit: room.edit }).ok, false);
  assert.equal(authorizeSnapshotRead(room.id, { view: room.view }).ok, false);
  const { pass, access, guest } = await ada("POST", `/${id}/rooms/${room.id}/pass`);
  assert.equal(access, "edit");
  assert.equal(guest, false);
  assert.equal(authorizeSnapshotWrite(room.id, { pass }).ok, true);

  const gus = await join("guest", "Gus");
  assert.deepEqual((await gus.call("GET", `/${id}/rooms`)).rooms, []);
  assert.equal((await gus.call("POST", `/${id}/rooms/${room.id}/pass`)).status, 404);
  await ada("PATCH", `/${id}/rooms/${room.id}`, { grant: { memberId: gus.id, access: "view" } });
  const { pass: read, ...rest } = await gus.call("POST", `/${id}/rooms/${room.id}/pass`);
  assert.equal(rest.guest, true);
  assert.equal(authorizeSnapshotRead(room.id, { pass: read }).ok, true);
  assert.equal(authorizeSnapshotWrite(room.id, { pass: read }).status, 403);
  const other = await newTeam();
  assert.equal((await other.ada("POST", `/${other.id}/rooms`, { roomId: room.id, edit: room.edit, title: "Mine" })).status, 409);
});

test("removing someone ends a pass they already hold", async () => {
  const { ada, id, join } = await newTeam();
  const room = newRoom();
  await ada("POST", `/${id}/rooms`, { roomId: room.id, edit: room.edit, title: "Proof" });
  const bo = await join("member", "Bo");
  const { pass } = await bo.call("POST", `/${id}/rooms/${room.id}/pass`);
  assert.ok(teamPassAccess(room.id, readRoomMeta(room.id), pass));
  await ada("DELETE", `/${id}/members/${bo.id}`);
  assert.equal(teamPassAccess(room.id, readRoomMeta(room.id), pass), null);
  assert.equal((await bo.call("GET", `/${id}`)).status, 401);
});

test("a pass asked for right after an access change works", async () => {
  const { ada, id, join } = await newTeam();
  const room = newRoom();
  await ada("POST", `/${id}/rooms`, { roomId: room.id, edit: room.edit, title: "Proof" });
  const bo = await join("member", "Bo");
  for (let i = 0; i < 30; i += 1) {
    const access = i % 2 ? "edit" : "view";
    await ada("PATCH", `/${id}/rooms/${room.id}`, { grant: { memberId: bo.id, access } });
    const { pass } = await bo.call("POST", `/${id}/rooms/${room.id}/pass`);
    assert.ok(teamPassAccess(room.id, readRoomMeta(room.id), pass));
  }
});

test("links follow the team's rules, and new links end the old ones", async () => {
  const { ada, id } = await newTeam();
  const room = newRoom();
  await ada("PATCH", `/${id}`, { settings: { maxLinkPolicy: "view" } });
  await ada("POST", `/${id}/rooms`, { roomId: room.id, edit: room.edit, title: "Proof" });
  assert.equal((await ada("PATCH", `/${id}/rooms/${room.id}`, { linkPolicy: "edit" })).status, 403);
  await ada("PATCH", `/${id}/rooms/${room.id}`, { linkPolicy: "view" });
  assert.equal(authorizeSnapshotRead(room.id, { view: room.view }).ok, true);
  assert.equal(authorizeSnapshotRead(room.id, { edit: room.edit }).ok, false);
  const links = await ada("POST", `/${id}/rooms/${room.id}/links`);
  assert.equal(links.edit, undefined);
  assert.equal(authorizeSnapshotRead(room.id, { view: room.view }).ok, false);
  assert.equal(authorizeSnapshotRead(room.id, { view: links.view }).ok, true);
});

test("taking a room out gives one new edit link and ends passes", async () => {
  const { ada, id } = await newTeam();
  const room = newRoom();
  await ada("POST", `/${id}/rooms`, { roomId: room.id, edit: room.edit, title: "Proof" });
  const { pass } = await ada("POST", `/${id}/rooms/${room.id}/pass`);
  const { edit } = await ada("DELETE", `/${id}/rooms/${room.id}`);
  assert.equal(authorizeSnapshotWrite(room.id, { edit }).ok, true);
  assert.equal(authorizeSnapshotWrite(room.id, { edit: room.edit }).ok, false);
  assert.equal(authorizeSnapshotWrite(room.id, { pass }).ok, false);
});

test("a room taken out gets the key the browser asked for, if it is a proper one", async () => {
  const { ada, id } = await newTeam();
  const key = "k".repeat(32);
  for (const [asked, taken] of [[key, true], ["short", false]]) {
    const room = newRoom();
    await ada("POST", `/${id}/rooms`, { roomId: room.id, edit: room.edit, title: "Proof" });
    const { edit } = await ada("DELETE", `/${id}/rooms/${room.id}`, undefined, {
      "x-vimtex-team": "1",
      "x-vimtex-edit": asked,
    });
    assert.equal(edit === asked, taken);
    assert.equal(authorizeSnapshotWrite(room.id, { edit }).ok, true);
  }
});

test("a sign-in link works once, and signing out ends the session", async () => {
  const { ada, id } = await newTeam();
  const { token } = await ada("POST", `/${id}/sign-in-links`, {});
  const phone = browser();
  assert.equal((await phone("POST", `/${id}/sign-in`, { token })).status, 200);
  assert.equal((await browser()("POST", `/${id}/sign-in`, { token })).status, 404);
  assert.equal((await ada("GET", `/${id}/sessions`)).sessions.length, 2);
  await phone("DELETE", `/${id}/sessions/current`);
  assert.equal((await ada("GET", `/${id}/sessions`)).sessions.length, 1);
});

test("the log says who did what, and only admins read it", async () => {
  const { ada, id, me, join } = await newTeam();
  const bo = await join("member", "Bo");
  await ada("PATCH", `/${id}/members/${bo.id}`, { role: "guest" });
  const { entries } = await ada("GET", `/${id}/audit?action=member.`);
  assert.deepEqual(entries.map((e) => e.action), ["member.role_changed", "member.joined"]);
  assert.equal(entries[0].actorId, me.id);
  assert.deepEqual(entries[0].detail, { name: "Bo", from: "member", to: "guest" });
  assert.equal((await bo.call("GET", `/${id}/audit`)).status, 403);
  const secrets = JSON.stringify((await ada("GET", `/${id}/audit`)).entries);
  assert.equal(secrets.includes(bo.token), false);
});

test("settings only take known names and values", async () => {
  const { ada, id } = await newTeam();
  for (const settings of [{ nope: 1 }, { maxLinkPolicy: "all" }, { constructor: true }]) {
    assert.equal((await ada("PATCH", `/${id}`, { settings })).status, 400);
  }
});
