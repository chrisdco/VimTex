/** Reading what nobody shared with you is always written in the log, whichever way it is read. */
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vimtex-reads-"));
process.env.ROOM_DATA_DIR = path.join(dir, "rooms");
process.env.TEAM_CREATE_PER_MINUTE = "1000";
const { teamRequest } = await import("./node.ts");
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
      url.split("?")[0].split("/").filter(Boolean),
    );
    cookie = res.headers.get("set-cookie")?.split(";")[0] ?? cookie;
    return { status: res.status, ...(await res.json()) };
  };
}

async function teamWithAdmin() {
  const ada = browser();
  const { id } = await ada("POST", "", { name: "Lab", myName: "Ada" });
  const bo = browser();
  const { token } = await ada("POST", `/${id}/invites`, { role: "admin" });
  await bo("POST", `/${id}/join`, { token, name: "Bo" });
  const { room } = await ada("POST", `/${id}/rooms`, { title: "Private", text: "secret" });
  const log = async (action) => (await ada("GET", `/${id}/audit?action=${action}`)).entries;
  return { ada, bo, at: `/${id}`, room: room.id, log };
}

test("an admin who reads a room's text through their role is in the log, once in a while", async () => {
  const { ada, bo, at, room, log } = await teamWithAdmin();
  await ada("PATCH", `${at}/rooms/${room}`, { defaultAccess: "none" });
  assert.equal((await ada("GET", `${at}/rooms/${room}/text`)).text, "secret");
  assert.deepEqual(await log("room.opened_by_role"), [], "Ada has a grant");
  assert.equal((await bo("GET", `${at}/rooms/${room}/text`)).text, "secret");
  assert.equal((await log("room.opened_by_role")).length, 1);
  await bo("GET", `${at}/rooms/${room}/text`);
  await bo("POST", `${at}/rooms/${room}/pass`);
  const entries = await log("room.opened_by_role");
  assert.deepEqual(entries.map((e) => e.actorName), ["Bo"]);
});

test("a room that was open to them before does not hide it", async () => {
  const { ada, bo, at, room, log } = await teamWithAdmin();
  await ada("PATCH", `${at}/rooms/${room}`, { defaultAccess: "view" });
  await bo("POST", `${at}/rooms/${room}/pass`);
  assert.equal((await log("room.opened_by_role")).length, 0);
  await ada("PATCH", `${at}/rooms/${room}`, { defaultAccess: "none" });
  await bo("POST", `${at}/rooms/${room}/pass`);
  assert.equal((await log("room.opened_by_role")).length, 1);
});

test("the notes of an export are only given to someone whose export is in the log", async () => {
  const { bo, at, log } = await teamWithAdmin();
  assert.equal((await bo("GET", `${at}/export/rooms`)).status, 409);
  await bo("POST", `${at}/export`);
  assert.equal((await bo("GET", `${at}/export/rooms`)).rooms.length, 1);
  assert.equal((await log("team.exported")).length, 1);
});
