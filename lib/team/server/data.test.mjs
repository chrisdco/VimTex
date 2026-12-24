/** Limits, trash, team deletion, the unused rooms rule, counts and logs, on a clock the test moves. */
import assert from "node:assert/strict";
import test from "node:test";
import { openTeamDb } from "./node.ts";
import { addMember, startSession } from "./members.ts";
import { createContext, createTeam, handleTeamRequest, runTeamJobs } from "./service.ts";

const DAY = 24 * 60 * 60 * 1000;
const T0 = Date.UTC(2026, 0, 10, 12);

/** A team over an in-memory database, with rooms that remember what they were told. */
async function lab() {
  const at = { now: T0, wake: null };
  const rooms = new Map();
  const down = new Set();
  const erased = [];
  const reach = (id) => {
    if (down.has(id)) throw new Error("unreachable");
    return rooms.get(id);
  };
  const gateway = {
    async attach(id, { linkPolicy }) {
      await new Promise((resolve) => setTimeout(resolve, 5));
      rooms.set(id, { text: `Note ${id}`, links: linkPolicy, usedAt: at.now, bytes: 1000, shutAt: 0 });
      return { ok: true };
    },
    async create(id, { text, linkPolicy }) {
      if (rooms.has(id)) return { ok: false, status: 409, error: "exists" };
      if (down.has("new")) throw new Error("unreachable");
      rooms.set(id, { text, links: linkPolicy, usedAt: at.now, changedAt: at.now, bytes: 1000, shutAt: 0 });
      return { ok: true };
    },
    dropMember: async (id) => (reach(id), true),
    async shut(id, _team, now) {
      Object.assign(reach(id), { links: "off", shutAt: now });
      return true;
    },
    async reopen(id, _team, links) {
      Object.assign(reach(id), { links });
      return { ok: true };
    },
    async erase(id) {
      reach(id);
      rooms.delete(id);
      erased.push(id);
      return true;
    },
    async readText(id) {
      return { ok: true, text: reach(id).text };
    },
    async about(id) {
      const room = reach(id);
      return { ok: true, usedAt: room.usedAt, changedAt: room.changedAt ?? null, bytes: room.bytes, expiresAt: null, versions: [] };
    },
  };
  let destroyed = 0;
  const sql = openTeamDb(":memory:");
  const ctx = createContext({
    teamId: "t1",
    sql,
    secret: "s",
    rooms: gateway,
    now: () => at.now,
    wakeAt: (time) => (at.wake = Math.min(at.wake ?? Infinity, time)),
    destroy: async () => void (destroyed += 1),
  });
  const as = (cookie) => async (method, path, body) => {
    const res = await handleTeamRequest(
      ctx,
      new Request(`http://app.test/api/teams/t1/${path}`, {
        method,
        headers: { "x-vimtex-team": "1", ...(cookie ? { cookie } : {}) },
        ...(body ? { body: JSON.stringify(body) } : {}),
      }),
      path.split("?")[0],
    );
    return { status: res.status, ...(await res.json()) };
  };
  const created = await createTeam(
    ctx,
    new Request("http://app.test/api/teams", {
      method: "POST",
      headers: { "x-vimtex-team": "1" },
      body: JSON.stringify({ name: "Lab", myName: "Ada" }),
    }),
  );
  const ada = as(created.headers.get("set-cookie").split(";")[0]);
  const person = (name, role) => {
    const { id } = addMember(ctx, name, role);
    return Object.assign(as(startSession(ctx, new Request("http://app.test"), id).split(";")[0]), { id });
  };
  const addRoom = (id, call = ada) => call("POST", "rooms", { roomId: id, title: `Title ${id}`, edit: "e", linkPolicy: "view" });
  /** Moves the clock the way an alarm would: from one wake-up to the next. */
  const until = async (time) => {
    for (let i = 0; i < 1000 && !destroyed; i += 1) {
      if (at.wake === null || at.wake > time) break;
      at.now = Math.max(at.now, at.wake);
      at.wake = null;
      await runTeamJobs(ctx);
    }
    at.now = Math.max(at.now, time);
  };
  const log = () => ctx.sql.all(`SELECT action FROM audit ORDER BY id`).map((r) => r.action);
  return { at, ctx, ada, as, person, rooms, down, erased, addRoom, until, log, gone: () => destroyed };
}

test("only new things are refused at a limit, with a sentence that helps", async () => {
  const { ctx, ada, addRoom, person } = await lab();
  const bo = person("Bo", "member");
  await addRoom("room1");
  for (let i = 0; i < 998; i += 1) {
    ctx.sql.run(
      `INSERT INTO rooms (id, title, default_access, link_policy, added_by, added_at) VALUES (?, 'x', 'edit', 'off', 'm', 1)`,
      `fill${i}`,
    );
  }
  // 999 of 1000: two people add one at the same moment, and only one gets in.
  const both = await Promise.all([addRoom("room2"), addRoom("room3", bo)]);
  assert.deepEqual(both.map((r) => r.status).sort(), [201, 409]);
  const refused = both.find((r) => r.status === 409);
  assert.match(refused.error, /1000 rooms, the most it can have\. Move one to trash/);
  assert.equal((await ada("POST", "rooms/room1/pass")).status, 200, "existing rooms still open");
  assert.equal((await ada("POST", "export")).status, 200, "and export still works");

  ctx.sql.run(`DELETE FROM rooms WHERE id LIKE 'fill%'`);
  ctx.sql.run(`INSERT OR REPLACE INTO room_stats (room_id, bytes, checked_at) VALUES ('room1', ?, 1)`, 3 * 1024 ** 3);
  assert.match((await addRoom("room9")).error, /all 2 GB of its storage/);

  for (let i = 0; i < 198; i += 1) addMember(ctx, `P${i}`, "guest");
  const invite = await ada("POST", "invites", { role: "member" });
  const late = await ada("POST", "join", { token: invite.token, name: "Late" });
  assert.equal(late.status, 409);
  assert.match(late.error, /200 people/);
  const { limits } = await ada("GET", "usage");
  assert.deepEqual(limits.find((l) => l.key === "people"), { key: "people", used: 200, max: 200 });
  assert.equal(limits.find((l) => l.key === "invites").used, 1, "a refused join does not use up the invite");
});

test("trash: out of sight at once, back with its links and access, gone after 30 days", async () => {
  const { at, ctx, ada, person, rooms, addRoom, until, log, erased } = await lab();
  const bo = person("Bo", "member");
  const guest = person("Gil", "guest");
  await addRoom("room1");
  await addRoom("room2");
  await ada("PATCH", "rooms/room1", { grant: { memberId: guest.id, access: "view" } });

  assert.equal((await bo("POST", "rooms/room1/trash")).status, 403, "not Bo's room");
  assert.equal((await ada("POST", "rooms/room1/trash")).status, 200);
  assert.equal((await ada("POST", "rooms/room1/pass")).status, 404, "no new passes, for owners too");
  assert.equal(rooms.get("room1").links, "off");
  assert.equal(rooms.get("room1").shutAt, at.now, "passes from before stop");
  assert.equal((await ada("GET", "rooms")).rooms.length, 1);
  assert.equal((await addRoom("room1")).status, 409, "or the trash would delete a room in use");

  const { rooms: listed } = await ada("GET", "trash");
  assert.deepEqual(listed, [
    { id: "room1", title: "Title room1", byName: "Ada", trashedAt: T0, goneAt: T0 + 30 * DAY },
  ]);
  assert.deepEqual((await bo("GET", "trash")).rooms, [], "others don't see its title");
  assert.equal((await bo("POST", "trash/room1/restore")).status, 404);
  assert.equal((await bo("DELETE", "trash/room1")).status, 403);

  await until(T0 + 29 * DAY);
  assert.equal(rooms.get("room1").text, "Note room1", "still there on day 29");
  const back = person("Cy", "admin"); // Ada's session is about to run out; any admin can do this.
  assert.equal((await back("POST", "trash/room1/restore")).status, 200);
  assert.equal(rooms.get("room1").links, "view", "its links work as before");
  const again = await back("GET", "rooms/room1");
  assert.equal(again.room.title, "Title room1");
  assert.ok(again.grants.some((g) => g.memberId === guest.id && g.access === "view"));

  await back("POST", "rooms/room1/trash");
  await back("PATCH", "", { settings: { maxLinkPolicy: "off" } });
  await back("POST", "trash/room1/restore");
  assert.equal(rooms.get("room1").links, "off", "but never more than the team allows by then");
  assert.equal((await back("GET", "rooms/room1")).room.linkPolicy, "off");
  await back("POST", "rooms/room1/trash");
  await until(T0 + 58 * DAY);
  assert.deepEqual(erased, []);
  await until(T0 + 60 * DAY);
  assert.deepEqual(erased, ["room1"]);
  assert.equal(rooms.has("room2"), true);
  for (const table of ["trash", "room_grants", "room_opens", "room_stats"]) {
    assert.equal(ctx.sql.all(`SELECT * FROM ${table} WHERE room_id = 'room1'`).length, 0, table);
  }
  assert.deepEqual(log().filter((a) => /trash|restor|delet/.test(a)), [
    "room.trashed", "room.restored", "room.trashed", "room.restored", "room.trashed", "room.deleted",
  ]);
});

test("a room that can't be reached is closed later, and not restored before", async () => {
  const { ada, rooms, down, addRoom, until } = await lab();
  await addRoom("room1");
  down.add("room1");
  await ada("POST", "rooms/room1/trash");
  assert.equal(rooms.get("room1").links, "view");
  assert.equal((await ada("POST", "trash/room1/restore")).status, 409);
  await until(T0 + 60_000);
  down.clear();
  await until(T0 + 3 * 60 * 60_000);
  assert.equal(rooms.get("room1").links, "off");
  assert.equal((await ada("POST", "trash/room1/restore")).status, 200);
});

test("deleting a team: the name, seven days, and any owner can undo", async () => {
  const { ada, person, rooms, addRoom, until, gone, erased, log } = await lab();
  const cy = person("Cy", "owner");
  const adam = person("Adam", "admin");
  const guest = person("Gil", "guest");
  for (let i = 0; i < 100; i += 1) await addRoom(`room${i}`);
  await ada("POST", "rooms/room5/trash");

  assert.equal((await adam("POST", "deletion", { name: "Lab" })).status, 403, "owners only");
  assert.equal((await ada("POST", "deletion", { name: "lab" })).status, 400);
  assert.equal((await ada("POST", "deletion", { name: "Lab" })).status, 201);
  assert.equal((await ada("POST", "deletion", { name: "Lab" })).status, 409);
  assert.deepEqual((await guest("GET", "deletion")).deletion, {
    byName: "Ada", askedAt: T0, dueAt: T0 + 7 * DAY,
  });
  await until(T0 + 6 * DAY);
  assert.equal((await cy("DELETE", "deletion")).status, 200, "another owner undoes it");
  await until(T0 + 8 * DAY);
  assert.equal(gone(), 0);
  assert.equal(rooms.size, 100);
  assert.ok(log().includes("team.deletion_asked") && log().includes("team.deletion_undone"));

  await ada("POST", "deletion", { name: "Lab" });
  await until(T0 + 15 * DAY - 1);
  assert.equal(erased.length, 0, "nothing before the seven days are over");
  assert.equal((await ada("GET", "rooms")).status, 200, "and the team works until then");
  await until(T0 + 16 * DAY);
  assert.equal(gone(), 1);
  assert.equal(rooms.size, 0, "every room, also the one in the trash");
  assert.equal(erased.length, 100);
});

test("an interrupted deletion continues, and the team's list goes last", async () => {
  const { at, ctx, ada, rooms, down, addRoom, until, gone, erased } = await lab();
  for (let i = 0; i < 90; i += 1) await addRoom(`room${i}`);
  for (const id of ["room3", "room44", "room80"]) down.add(id);
  await ada("POST", "deletion", { name: "Lab" });

  // One run does one batch, and then the server stops.
  at.now = T0 + 7 * DAY;
  at.wake = null;
  await runTeamJobs(ctx);
  assert.ok(erased.length > 0 && erased.length < 90, `${erased.length} erased`);
  assert.equal((await ada("GET", "")).status, 401, "everyone is out from the first moment");

  await until(at.now + 60 * 60_000);
  assert.equal(gone(), 0, "not while a room still holds text");
  assert.equal(rooms.size, 3);
  down.clear();
  await until(at.now + 2 * 60 * 60_000);
  assert.equal(rooms.size, 0);
  assert.equal(new Set(erased).size, erased.length, "no room was erased twice");
  assert.equal(gone(), 1);
});

test("the unused rooms rule: off by default, shown first, warned about, then trash", async () => {
  const { at, ada, person, rooms, addRoom, until, log, ctx } = await lab();
  await addRoom("old1");
  await addRoom("old2");
  await addRoom("keep");
  await addRoom("link");
  await until(T0 + 200 * DAY);
  const owner = person("Cy", "owner");
  await addRoom("fresh", owner);
  assert.equal((await owner("GET", "retention")).days, null);
  assert.equal(rooms.size, 5, "nothing happens on its own");

  const preview = await owner("GET", "retention?days=180");
  assert.deepEqual(preview.touches.map((r) => r.id).sort(), ["keep", "link", "old1", "old2"]);
  assert.equal(preview.touches[0].movesAt, at.now + 14 * DAY, "never sooner than 14 days from now");
  assert.equal(log().filter((a) => a === "room.unused_warning").length, 0, "looking changes nothing");
  assert.equal((await ada("GET", "retention")).status, 401);
  assert.equal((await owner("POST", "retention", { days: 1 })).status, 400);

  await owner("POST", "retention/keep", { roomId: "keep", keep: true });
  await owner("POST", "retention", { days: 180 });
  const start = at.now;
  await until(start + DAY);
  const warnings = ctx.sql.all(`SELECT detail FROM audit WHERE action = 'room.unused_warning'`);
  assert.equal(warnings.length, 3);
  assert.ok(JSON.parse(warnings[0].detail).movesAt >= start + 14 * DAY);

  // One is opened by a member, one is edited by someone with a link.
  assert.equal((await owner("POST", "rooms/old2/pass")).status, 200);
  rooms.get("link").usedAt = at.now;
  await until(start + 13 * DAY);
  assert.equal((await owner("GET", "trash")).rooms.length, 0);
  await until(start + 17 * DAY);
  const { rooms: trashed } = await owner("GET", "trash");
  assert.deepEqual(trashed.map((r) => [r.id, r.byName]), [["old1", "The unused rooms rule"]]);

  assert.equal((await owner("POST", "trash/old1/restore")).status, 200);
  await until(start + 60 * DAY);
  assert.equal((await person("Di", "admin")("GET", "trash")).rooms.length, 0, "a restored room starts from zero");
});

test("counts per day hold numbers only", async () => {
  const { at, ctx, ada, person, addRoom } = await lab();
  const bo = person("Bo", "member");
  await addRoom("room1");
  for (const call of [ada, bo, ada]) await call("POST", "rooms/room1/pass");
  at.now += DAY;
  await ada("GET", "rooms");
  at.now += 10 * 60_000;
  await ada("GET", "rooms");
  await ada("POST", "export");
  const { days } = await ada("GET", "usage");
  assert.deepEqual(days.slice(0, 2), [
    { day: "2026-01-11", roomsOpened: 0, peopleActive: 1, exports: 1 },
    { day: "2026-01-10", roomsOpened: 1, peopleActive: 2, exports: 0 },
  ]);
  assert.equal(days.length, 7);
  assert.deepEqual(
    ctx.sql.all(`SELECT name FROM pragma_table_info('usage_days')`).map((c) => c.name),
    ["day", "what", "n"],
  );
});

test("one log line per request, with an id people can quote and nothing about them", async (t) => {
  const { ctx, ada, addRoom } = await lab();
  await addRoom("secretroom1");
  const lines = [];
  t.mock.method(console, "log", (line) => lines.push(line));
  t.mock.method(console, "error", (line) => lines.push(line));
  assert.equal((await ada("POST", "rooms/secretroom1/pass")).status, 200);
  const missing = await ada("GET", "rooms/nosuchroom");
  assert.equal(missing.status, 404);
  ctx.settings = () => {
    throw new Error("boom");
  };
  const crash = await ada("GET", "usage");
  assert.equal(crash.status, 500);
  assert.doesNotMatch(crash.error, /boom/);
  t.mock.restoreAll();
  const [ok, notFound, failed, error] = lines.map((line) => JSON.parse(line));
  assert.deepEqual(Object.keys(ok), ["event", "method", "route", "status", "ms", "requestId"]);
  assert.equal(ok.route, "rooms/:id/pass");
  assert.equal(notFound.requestId, missing.requestId);
  assert.equal(failed.status, 500);
  assert.equal(error.requestId, crash.requestId);
  assert.match(error.error, /boom/);
  assert.doesNotMatch(lines.join("\n"), /secretroom1|nosuchroom|Ada/);
});

test("the room list knows when a note last changed, and does not wait for a silent room", async () => {
  const { at, ada, addRoom, rooms, down } = await lab();
  await addRoom("room1");
  await addRoom("room2");
  for (const id of ["room1", "room2"]) assert.equal((await ada("POST", `rooms/${id}/pass`)).status, 200);
  const changed = async () =>
    Object.fromEntries((await ada("GET", "rooms")).rooms.map((r) => [r.id, r.changedAt]));
  rooms.get("room1").changedAt = at.now;
  assert.deepEqual(await changed(), { room1: at.now, room2: null });

  // Asked again after half a minute, not on every look at the list.
  const first = at.now;
  at.now += 10_000;
  rooms.get("room1").changedAt = at.now;
  assert.equal((await changed()).room1, first);
  at.now += 30_000;
  down.add("room2");
  assert.deepEqual(await changed(), { room1: first + 10_000, room2: null });

  // Nobody has been in it since it was last asked.
  at.now += 60 * 60_000;
  await changed();
  rooms.get("room1").changedAt = at.now;
  at.now += 60 * 60_000;
  assert.equal((await changed()).room1, first + 10_000);
});

test("search finds words inside notes, only in rooms shared with the person", async () => {
  const { at, ctx, ada, person, rooms, down, addRoom, until } = await lab();
  const bo = person("Bo", "member");
  const gil = person("Gil", "guest");
  await addRoom("room1");
  await addRoom("room2", bo);
  await addRoom("room3");
  rooms.get("room1").text = "Heat\nwe use $\\nabla \\cdot E$ here\nend";
  rooms.get("room2").text = "Only \\nabla";
  rooms.get("room3").text = "İ 100% of A_1 É";
  await ada("PATCH", "rooms/room2", { defaultAccess: "none" });
  assert.equal((await gil("GET", "search?q=nabla")).waiting, 0, "a guest does not learn of other rooms");
  assert.equal((await bo("GET", "search?q=nabla")).waiting, 3, "says when notes are not read yet");
  await until(at.now + 60_000);

  const find = async (call, q) => {
    const { hits } = await call("GET", `search?q=${encodeURIComponent(q)}`);
    return hits.map((h) => h.id);
  };
  const { hits, waiting } = await bo("GET", `search?q=${encodeURIComponent("\\Nabla \\cdot")}`);
  assert.equal(waiting, 0);
  assert.deepEqual(hits, [
    { readAt: hits[0]?.readAt, id: "room1", title: "Title room1", before: "we use $", match: "\\nabla \\cdot", after: " E$ here" },
  ]);
  assert.deepEqual(await find(bo, "cdot heat"), ["room1"], "words may be apart");
  assert.deepEqual(await find(bo, "100% of a_1"), ["room3"], "% and _ are ordinary signs");
  assert.equal((await bo("GET", `search?q=${encodeURIComponent("a_1 É")}`)).hits[0].match, "A_1 É");
  assert.deepEqual(await find(bo, "a"), [], "one letter finds nothing");

  // Nobody shared room2: an owner may open it, which is logged, but search does not show it.
  assert.deepEqual(await find(ada, "\\nabla"), ["room1"]);
  assert.deepEqual(await find(gil, "\\nabla"), []);
  await ada("PATCH", "rooms/room2", { grant: { memberId: gil.id, access: "view" } });
  assert.deepEqual(await find(gil, "\\nabla"), ["room2"]);
  await ada("PATCH", "rooms/room2", { grant: { memberId: gil.id, access: "none" } });
  assert.deepEqual(await find(gil, "\\nabla"), [], "gone together with the access");

  // A change is found after the room has been quiet, and a room that does not answer keeps its text.
  await bo("POST", "rooms/room3/pass");
  rooms.get("room3").text = "Entropy";
  down.add("room1");
  await until(at.now + 9 * 60_000);
  assert.deepEqual(await find(bo, "entropy"), []);
  await until(at.now + 2 * 60_000);
  assert.deepEqual(await find(bo, "entropy"), ["room3"]);
  await bo("POST", "rooms/room1/pass");
  await until(at.now + 11 * 60_000);
  assert.deepEqual(await find(bo, "\\nabla"), ["room1", "room2"]);
  down.clear();

  await ada("POST", "rooms/room3/trash");
  assert.equal(ctx.sql.all(`SELECT 1 FROM note_texts WHERE room_id = 'room3'`).length, 0);
  await ada("POST", "trash/room3/restore");
  await until(at.now + 60_000);
  assert.deepEqual(await find(bo, "entropy"), ["room3"]);
});

test("a handout gives 100 people a copy each, which only they and the teacher see", async () => {
  const { at, ctx, ada, person, rooms, down, until } = await lab();
  const tea = person("Tea", "member");
  const kids = Array.from({ length: 100 }, (_, i) => person(`Kid ${i}`, i % 2 ? "guest" : "member"));
  const memberIds = kids.map((kid) => kid.id);
  const due = T0 + 7 * DAY;
  const made = await tea("POST", "handouts", { title: "Homework 1", text: "{{name}}: prove it.", memberIds, dueAt: due });
  assert.equal(made.status, 201);
  const list = async (call = tea) => (await call("GET", "handouts")).handouts[0];
  assert.equal((await list()).copies.filter((c) => c.state === "ready").length, 20);
  await until(at.now + 5000);
  const { copies } = await list();
  assert.equal(copies.filter((c) => c.state === "ready").length, 100);
  assert.equal(new Set(copies.map((c) => c.roomId)).size, 100);

  assert.equal(rooms.get(copies.find((c) => c.name === "Kid 3").roomId).text, "Kid 3: prove it.");

  const mine = (await kids[3]("GET", "rooms")).rooms;
  assert.deepEqual(mine.map((r) => [r.title, r.access]), [["Homework 1 – Kid 3", "edit"]]);
  assert.equal((await kids[4]("GET", "rooms")).rooms.length, 1);
  const copy = (n) => copies.find((c) => c.memberId === kids[n].id).roomId;
  assert.equal((await kids[4]("POST", `rooms/${copy(3)}/pass`)).status, 404);
  assert.equal((await kids[4]("GET", "handouts")).handouts.length, 0, "a student sees no list of the others");
  assert.equal((await kids[3]("GET", "handouts")).status, 403);
  assert.equal((await tea("POST", `rooms/${copy(3)}/pass`)).access, "edit");
  assert.equal((await list(ada)).copies.length, 100, "admins see it too");

  // Who has started, and when it last changed.
  assert.equal((await list()).copies.find((c) => c.memberId === kids[3].id).openedAt, null);
  await until(at.now + 60_000);
  await kids[3]("POST", `rooms/${copy(3)}/pass`);
  rooms.get(copy(3)).changedAt = at.now;
  const started = (await list()).copies.filter((c) => c.openedAt !== null);
  assert.deepEqual(started.map((c) => [c.name, c.openedAt, c.changedAt]), [["Kid 3", at.now, at.now]]);

  // One more student later: only the missing copy is made.
  const late = person("Late", "guest");
  const { id } = made;
  assert.equal((await tea("POST", `handouts/${id}/people`, { memberIds: [...memberIds, late.id] })).added, 1);
  assert.equal(rooms.size, 101);

  // The deadline, and more time for one person before and after it.
  await tea("PATCH", `handouts/${id}/people/${kids[5].id}`, { dueAt: due + DAY });
  await until(due - 1000);
  assert.equal((await kids[3]("POST", `rooms/${copy(3)}/pass`)).access, "edit");
  await until(due + 1000);
  assert.equal((await kids[3]("POST", `rooms/${copy(3)}/pass`)).access, "view");
  assert.equal((await kids[5]("POST", `rooms/${copy(5)}/pass`)).access, "edit");
  assert.equal((await tea("POST", `rooms/${copy(3)}/pass`)).access, "edit", "the teacher can still write");
  await tea("PATCH", `handouts/${id}/people/${kids[3].id}`, { dueAt: due + DAY });
  assert.equal((await kids[3]("POST", `rooms/${copy(3)}/pass`)).access, "edit");
  await until(due + DAY + 1000);
  assert.equal((await list()).copies.filter((c) => c.closed).length, 101);

  // A copy somebody was taken out of stays closed to them when the deadline moves.
  await ada("PATCH", `rooms/${copy(6)}`, { grant: { memberId: kids[6].id, access: "none" } });
  await tea("PATCH", `handouts/${id}`, { dueAt: null });
  assert.equal((await kids[7]("POST", `rooms/${copy(7)}/pass`)).access, "edit");
  assert.equal((await kids[6]("POST", `rooms/${copy(6)}/pass`)).status, 404);

  assert.equal((await tea("DELETE", `handouts/${id}`)).status, 200);
  assert.equal((await kids[3]("GET", "rooms")).rooms.length, 1, "the copies stay");
  assert.equal(ctx.sql.all(`SELECT 1 FROM handout_copies`).length, 0);
  assert.equal(down.size, 0);
});

test("handing out: refusals, a room service that fails, and a copy that was deleted", async () => {
  const { at, ctx, ada, person, rooms, down, until } = await lab();
  const kid = person("Kid", "member");
  const other = person("Other", "member");
  const boss = person("Boss", "admin");
  const post = (body) => ada("POST", "handouts", { title: "H", text: "x", memberIds: [kid.id], ...body });
  assert.equal((await post({ memberIds: [] })).status, 400);
  assert.equal((await post({ dueAt: at.now - 1 })).status, 400);
  assert.match((await post({ memberIds: [boss.id] })).error, /Boss is an admin and can open every copy/);
  for (let i = 0; i < 999; i += 1) {
    ctx.sql.run(
      `INSERT INTO rooms (id, title, default_access, link_policy, added_by, added_at) VALUES (?, 'x', 'none', 'off', 'm', 1)`,
      `fill${i}`,
    );
  }
  assert.match((await post({ memberIds: [kid.id, other.id] })).error, /needs 2 new rooms, and this team has place for 1 more/);
  ctx.sql.run(`DELETE FROM rooms`);
  assert.deepEqual((await ada("GET", "handouts")).handouts, [], "a refused handout leaves nothing behind");

  down.add("new");
  const { id } = await post({});
  const copy = async () => (await ada("GET", "handouts")).handouts[0].copies[0];
  assert.equal((await copy())?.state, "waiting");
  down.clear();
  // The room was made, but the answer got lost.
  rooms.set((await copy()).roomId, { text: "x", links: "off", usedAt: at.now, bytes: 1, shutAt: 0 });
  await until(at.now + 61_000);
  assert.equal((await copy()).state, "ready");

  const { roomId } = await copy();
  await ada("POST", `rooms/${roomId}/trash`);
  assert.equal((await copy()).state, "trash");
  assert.equal((await ada("POST", `handouts/${id}/people`, { memberIds: [kid.id] })).added, 0);
  await ada("DELETE", `trash/${roomId}`);
  assert.equal((await ada("POST", `handouts/${id}/people`, { memberIds: [kid.id] })).added, 1);
  assert.notEqual((await copy()).roomId, roomId);
});
