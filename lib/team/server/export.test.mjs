/** Export and deletion with real room files: what is in the zip, and what is left on disk. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import * as Y from "yjs";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vimtex-export-"));
process.env.ROOM_DATA_DIR = path.join(dir, "rooms");
process.env.YPERSISTENCE = path.join(dir, "yjs");
process.env.TEAM_CREATE_PER_MINUTE = "1000";
const { teamRequest } = await import("./node.ts");
const { exportTeam } = await import("../export.ts");
const require = createRequire(import.meta.url);
const { upsertRoomMeta, readRoomMeta, isRoomExpired } = require("../../../scripts/y-ws/room-meta.js");
const { createSnapshot, seedLiveYDoc, listSnapshots } = require("../../../scripts/y-ws/room-snapshots.js");
const { docs, readRoomText, getPersistence } = require("../../../scripts/y-ws/utils.js");
const { createEditSecret, createViewToken, teamPassAccess } = require("../../../scripts/y-ws/room-auth.js");
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));

let cookie = "";
async function send(method, url, body) {
  const res = await teamRequest(
    new Request(`http://app.test/api/teams${url}`, {
      method,
      headers: { "x-vimtex-team": "1", ...(cookie ? { cookie } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    }),
    url.split("?")[0].split("/").filter(Boolean),
  );
  const set = res.headers.get("set-cookie");
  if (set) cookie = set.split(";")[0];
  return { status: res.status, ...(await res.json()) };
}

function newRoom(id, text) {
  const edit = createEditSecret();
  upsertRoomMeta(id, { editSecret: edit });
  const doc = new Y.Doc();
  doc.getText("codemirror").insert(0, text);
  const update = Y.encodeStateAsUpdate(doc);
  seedLiveYDoc(id, update);
  createSnapshot(id, update, `Before the exam`, { createdBy: { name: "Ada" } });
  return edit;
}

test("a team in one zip: notes, versions, people, activity, and no secrets", async () => {
  const team = await send("POST", "", { name: "Lab", myName: "Ada" });
  const at = (url) => `/${team.id}${url}`;
  const secrets = [cookie.split("=")[1]];
  for (let i = 1; i <= 23; i += 1) {
    const id = `room${String(i).padStart(2, "0")}`;
    const edit = newRoom(id, `# Note ${i}\n\n\\(x_{${i}}\\)\n`);
    secrets.push(edit, createViewToken(id));
    const title = i <= 2 ? "Proof: a/b" : `Week ${i}`;
    const added = await send("POST", at("/rooms"), { roomId: id, edit, title, linkPolicy: "edit" });
    assert.equal(added.status, 201);
  }
  const saved = await send("POST", at("/library/macros"), {
    macros: [{ name: "norm", args: 1, body: "\\lVert #1 \\rVert", note: "" }],
  });
  assert.ok(saved.status < 300, saved.error);
  const withMacro = await send("POST", at("/rooms"), { title: "Uses a macro", text: "\\(\\norm{x}\\)\n" });
  assert.equal(withMacro.status, 201);
  const invite = await send("POST", at("/invites"), { role: "member" });
  const link = await send("POST", at("/sign-in-links"));
  const { pass } = await send("POST", at("/rooms/room01/pass"));
  secrets.push(invite.token, link.token, pass);
  await send("POST", at("/rooms/room05/trash"));
  // This one can't be read: its text is nowhere on the server.
  upsertRoomMeta("room07", { teamId: "somebody-else" });

  const progress = [];
  const call = async (url, method = "GET") => {
    const { status, ...body } = await send(method, at(url));
    if (status >= 400) throw new Error(body.error);
    return body;
  };
  const made = await exportTeam(call, "tex", (done, total) => progress.push([done, total]));
  assert.deepEqual([made.rooms, made.missing], [24, 1]);
  assert.deepEqual(progress, [[0, 24], [10, 24], [20, 24], [24, 24]]);

  const file = path.join(dir, "team.zip");
  fs.writeFileSync(file, Buffer.from(await made.file.arrayBuffer()));
  const out = path.join(dir, "out");
  assert.match(execFileSync("unzip", ["-t", file], { encoding: "utf8" }), /No errors detected/);
  execFileSync("unzip", ["-q", file, "-d", out]);

  assert.equal(fs.readdirSync(path.join(out, "notes")).length, 22);
  assert.deepEqual(fs.readdirSync(path.join(out, "trash")), ["Week 5.tex"]);
  assert.match(fs.readFileSync(path.join(out, "notes", "Proof a b.tex"), "utf8"), /documentclass[^]*x_\{1\}/);
  assert.match(fs.readFileSync(path.join(out, "notes", "Proof a b 2.tex"), "utf8"), /x_\{2\}/);
  assert.match(fs.readFileSync(path.join(out, "notes", "Uses a macro.tex"), "utf8"), /newcommand\{\\norm\}/);
  const json = (name) => JSON.parse(fs.readFileSync(path.join(out, name), "utf8"));
  assert.equal(json("rooms.json").find((r) => r.id === "room01").versions[0].label, "Before the exam");
  assert.equal(json("rooms.json").find((r) => r.id === "room01").versions[0].by, "Ada");
  assert.deepEqual(json("people.json").map((p) => [p.name, p.role]), [["Ada", "owner"]]);
  assert.equal(json("team.json").name, "Lab");
  assert.equal(json("activity.json")[0].action, "team.exported");
  assert.match(fs.readFileSync(path.join(out, "README.txt"), "utf8"), /could not be read[^]*Week 7 \(room07\)/);

  const everything = execFileSync("unzip", ["-p", file], { encoding: "utf8" });
  for (const secret of secrets) assert.ok(!everything.includes(secret), "a secret is in the export");
  assert.doesNotMatch(everything, /token_hash|editSecret/i);

  const md = await exportTeam(call, "md", () => {});
  fs.writeFileSync(file, Buffer.from(await md.file.arrayBuffer()));
  assert.match(execFileSync("unzip", ["-p", file, "notes/Week 3.md"], { encoding: "utf8" }), /\$x_\{3\}\$/);
});

test("drawings are in the Markdown export as pictures, live or from the last version", async () => {
  const team = await send("POST", "", { name: "Lab", myName: "Ada" });
  const call = async (url, method = "GET") => send(method, `/${team.id}${url}`);
  for (const id of ["draw1", "draw2"]) {
    const edit = createEditSecret();
    upsertRoomMeta(id, { editSecret: edit });
    const doc = new Y.Doc();
    doc.getText("codemirror").insert(0, "Look:\n[sketch:ab12]\n[sketch:none]\n");
    doc.getMap("sketches").set("ab12/a", { c: 1, p: [10, 10, 200, 100] });
    // Not in the note, so it stays behind.
    doc.getMap("sketches").set("zz99/a", { c: 1, p: [77, 77] });
    const update = Y.encodeStateAsUpdate(doc);
    if (id === "draw1") seedLiveYDoc(id, update);
    else createSnapshot(id, update, "Only copy");
    assert.equal((await send("POST", `/${team.id}/rooms`, { roomId: id, edit, title: id })).status, 201);
  }
  await call("/export", "POST");
  const { rooms } = await call("/export/rooms?after=");
  assert.deepEqual(rooms[0].sketches, { ab12: [{ c: 1, p: [10, 10, 200, 100] }] });

  const file = path.join(dir, "draw.zip");
  const md = await exportTeam(call, "md", () => {});
  fs.writeFileSync(file, Buffer.from(await md.file.arrayBuffer()));
  for (const name of ["draw1", "draw2"]) {
    const note = execFileSync("unzip", ["-p", file, `notes/${name}.md`], { encoding: "utf8" });
    assert.match(note, /!\[Sketch\]\(data:image\/svg\+xml;base64,\S+\)\n<!-- Empty sketch -->/, name);
  }
  const list = execFileSync("unzip", ["-p", file, "rooms.json"], { encoding: "utf8" });
  assert.doesNotMatch(list, /200,\s*100/, "strokes are not kept twice");
});

test("only those who may export can", async () => {
  const team = await send("POST", "", { name: "Lab", myName: "Ada" });
  const owner = cookie;
  const invite = await send("POST", `/${team.id}/invites`, { role: "member" });
  await send("POST", `/${team.id}/join`, { token: invite.token, name: "Bo" });
  for (const [method, url] of [["POST", "/export"], ["GET", "/export/rooms"], ["GET", "/usage"]]) {
    assert.equal((await send(method, `/${team.id}${url}`)).status, 403, url);
  }
  cookie = owner;
});

test("deleting for good empties memory and disk, and old links and passes stay closed", async () => {
  const team = await send("POST", "", { name: "Lab", myName: "Ada" });
  const edit = newRoom("gone1", "very private");
  await send("POST", `/${team.id}/rooms`, { roomId: "gone1", edit, title: "Private" });
  const { pass } = await send("POST", `/${team.id}/rooms/gone1/pass`);
  assert.ok(teamPassAccess("gone1", readRoomMeta("gone1"), pass));

  await send("POST", `/${team.id}/rooms/gone1/trash`);
  assert.equal(teamPassAccess("gone1", readRoomMeta("gone1"), pass), null, "a pass from before stops");
  assert.equal(await readRoomText("gone1"), "very private");
  await new Promise((resolve) => setTimeout(resolve, 200)); // written to disk by now
  docs.get("gone1").destroy();
  docs.delete("gone1");
  assert.equal(await readRoomText("gone1"), "very private", "also read from disk");

  assert.equal((await send("DELETE", `/${team.id}/trash/gone1`)).status, 200);
  assert.equal(await readRoomText("gone1"), null);
  assert.equal((await getPersistence().provider.getYDoc("gone1")).getText("codemirror").toString(), "");
  assert.deepEqual(listSnapshots("gone1"), []);
  assert.equal(isRoomExpired(readRoomMeta("gone1")), true, "nobody can open a new room behind the old link");
  assert.equal((await send("GET", `/${team.id}/trash`)).rooms.length, 0);
});

test("a deleted team leaves no file, and a deletion that was due while the server was off runs at start", async () => {
  const { openTeamDb, resumeTeams } = await import("./node.ts");
  const team = await send("POST", "", { name: "Lab", myName: "Ada" });
  const edit = newRoom("last1", "text");
  await send("POST", `/${team.id}/rooms`, { roomId: "last1", edit, title: "Last" });
  assert.equal((await send("POST", `/${team.id}/deletion`, { name: "Lab" })).status, 201);
  const file = path.join(dir, "teams", `${team.id}.sqlite`);
  // As if the server was stopped here and started eight days later.
  globalThis.__vimtexTeams.delete(team.id);
  const db = openTeamDb(file);
  db.run(`UPDATE team_deletion SET due_at = 1`);
  db.close();
  resumeTeams();
  for (let i = 0; i < 100 && fs.existsSync(file); i += 1) await new Promise((r) => setTimeout(r, 50));
  assert.equal(fs.existsSync(file), false);
  assert.equal(fs.existsSync(`${file}-wal`), false);
  assert.deepEqual(listSnapshots("last1"), []);
  assert.equal((await send("GET", `/${team.id}`)).status, 404);
});
