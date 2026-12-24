/** Moving a room into a team, and whose name its versions carry. */
import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import test from "node:test";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vimtex-move-"));
process.env.ROOM_DATA_DIR = path.join(dir, "rooms");
process.env.TEAM_CREATE_PER_MINUTE = "1000";
const { teamRequest } = await import("./node.ts");
const require = createRequire(import.meta.url);
const { upsertRoomMeta, readRoomMeta } = require("../../../scripts/y-ws/room-meta.js");
const { authorizeSnapshotWrite, snapshotAuthor } = require("../../../scripts/y-ws/snapshot-access.js");
const { createEditSecret } = require("../../../scripts/y-ws/room-auth.js");
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));

function browser() {
  let cookie = "";
  return async (method, url, body) => {
    const res = await teamRequest(
      new Request(`http://app.test/api/teams${url}`, {
        method,
        headers: { "x-vimtex-team": "1", ...(cookie ? { cookie } : {}) },
        ...(body ? { body: JSON.stringify(body) } : {}),
      }),
      url.split("/").filter(Boolean),
    );
    cookie = res.headers.get("set-cookie")?.split(";")[0] ?? cookie;
    return { status: res.status, ...(await res.json()) };
  };
}

let n = 0;
async function teamAndRoom() {
  const ada = browser();
  const team = await ada("POST", "", { name: "Lab", myName: "Ada" });
  const roomId = `move${(n += 1)}${Date.now()}`;
  const edit = createEditSecret();
  upsertRoomMeta(roomId, { editSecret: edit });
  return { ada, team, roomId, edit };
}

test("a move that stopped after the room changed hands can be finished", async () => {
  const { ada, team, roomId, edit } = await teamAndRoom();
  // The room was told, but the team never wrote it down.
  upsertRoomMeta(roomId, { teamId: team.id, linkPolicy: "off" });
  const body = { roomId, edit, title: "Notes" };
  assert.equal((await ada("POST", `/${team.id}/rooms`, { ...body, edit: "wrong" })).status, 403);
  assert.equal((await ada("POST", `/${team.id}/rooms`, body)).status, 201);
  assert.equal((await ada("POST", `/${team.id}/rooms/${roomId}/pass`)).access, "edit");

  const other = browser();
  const theirs = await other("POST", "", { name: "Other", myName: "Eve" });
  assert.equal((await other("POST", `/${theirs.id}/rooms`, body)).status, 409);
  assert.equal(readRoomMeta(roomId).teamId, team.id);
});

test("an old edit link can't be used to add a room again and gain access", async () => {
  const { ada, team, roomId, edit } = await teamAndRoom();
  await ada("POST", `/${team.id}/rooms`, { roomId, edit, title: "Notes" });
  await ada("PATCH", `/${team.id}/rooms/${roomId}`, { defaultAccess: "view" });
  const { token } = await ada("POST", `/${team.id}/invites`, { role: "member" });
  const bo = browser();
  await bo("POST", `/${team.id}/join`, { token, name: "Bo" });
  const again = await bo("POST", `/${team.id}/rooms`, { roomId, edit, title: "Mine", linkPolicy: "edit" });
  assert.equal(again.status, 409);
  assert.equal((await bo("POST", `/${team.id}/rooms/${roomId}/pass`)).access, "view");
  assert.equal(readRoomMeta(roomId).linkPolicy, "off");
});

test("a version by a member carries the name from the pass, not from the request", async () => {
  const { ada, team, roomId, edit } = await teamAndRoom();
  const claim = { name: "Someone else", clientId: 7, memberId: "m-forged" };
  const byLink = authorizeSnapshotWrite(roomId, { edit });
  assert.deepEqual(snapshotAuthor(byLink, claim), { name: "Someone else", clientId: 7 });

  await ada("POST", `/${team.id}/rooms`, { roomId, edit, title: "Notes" });
  const { pass } = await ada("POST", `/${team.id}/rooms/${roomId}/pass`);
  const byPass = authorizeSnapshotWrite(roomId, { pass });
  assert.deepEqual(snapshotAuthor(byPass, claim), { name: "Ada", memberId: team.me.id });
});
