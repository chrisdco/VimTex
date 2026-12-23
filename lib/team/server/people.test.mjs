/** Invites, guest end dates and link rules, with a clock and rooms the test controls. */
import assert from "node:assert/strict";
import test from "node:test";
import { openTeamDb } from "./node.ts";
import { createContext, createTeam, handleTeamRequest, runTeamJobs } from "./service.ts";

const DAY = 24 * 60 * 60 * 1000;

async function lab() {
  const world = { now: Date.UTC(2026, 0, 1), wake: null, dropped: [], links: {}, down: false };
  const ctx = createContext({
    teamId: "t1",
    sql: openTeamDb(":memory:"),
    secret: "s",
    now: () => world.now,
    wakeAt: (at) => (world.wake = Math.min(at, world.wake ?? Infinity)),
    rooms: {
      attach: async (id, { linkPolicy }) => ((world.links[id] = linkPolicy), { ok: true }),
      setLinkPolicy: async (id, _team, policy) => {
        if (world.down) return { ok: false, status: 503, error: "down" };
        world.links[id] = policy;
        return { ok: true };
      },
      dropMember: async (room, _team, member) => (world.dropped.push(`${room}:${member}`), true),
    },
  });
  const browser = () => {
    let cookie = "";
    return async (method, path, body) => {
      const request = new Request("http://app.test/api/teams/t1", {
        method,
        headers: { "x-vimtex-team": "1", cookie },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
      const url = new URL(path, "http://app.test/");
      const res = path === "create"
        ? await createTeam(ctx, request)
        : await handleTeamRequest(ctx, new Request(url, request), url.pathname);
      cookie = res.headers.get("set-cookie")?.split(";")[0] ?? cookie;
      return { status: res.status, ...(await res.json()) };
    };
  };
  const ana = browser();
  await ana("POST", "create", { name: "Lab", myName: "Ana" });
  const join = async (role, name, invite = {}) => {
    const { token } = await ana("POST", "/invites", { role, ...invite });
    const call = browser();
    const { member } = await call("POST", "/join", { token, name });
    return { call, id: member.id, token };
  };
  const work = async () => {
    for (let i = 0; i < 10 && world.wake !== null && world.wake <= world.now; i += 1) {
      world.wake = null;
      await runTeamJobs(ctx);
    }
  };
  return { ctx, world, ana, browser, join, work };
}

test("a closed invite says why it stopped", async () => {
  const { ana, browser, join, world } = await lab();
  const why = async (token) => (await browser()("POST", "/join", { token })).error;
  assert.match(await why((await join("member", "Ben")).token), /already been used/);
  const cancelled = await ana("POST", "/invites", {});
  await ana("DELETE", `/invites/${cancelled.id}`);
  assert.match(await why(cancelled.token), /cancelled/);
  const old = await ana("POST", "/invites", { days: 1 });
  world.now += DAY;
  assert.match(await why(old.token), /expired/);
  assert.match(await why("nonsense"), /isn't complete/);
  assert.equal((await ana("GET", "/invites")).invites.length, 0);
});

test("two people can't take the last place, and no invite makes an owner", async () => {
  const { ana, browser } = await lab();
  assert.equal((await ana("POST", "/invites", { role: "owner" })).status, 400);
  const { token } = await ana("POST", "/invites", { role: "member" });
  const both = await Promise.all(["Ben", "Cy"].map((name) => browser()("POST", "/join", { token, name })));
  assert.deepEqual(both.map((r) => r.status).sort(), [201, 404]);
});

test("removing someone cancels the invites they made", async () => {
  const { ana, browser, join } = await lab();
  const ben = await join("member", "Ben");
  const { token } = await ben.call("POST", "/invites", {});
  await ana("DELETE", `/members/${ben.id}`);
  assert.match((await browser()("POST", "/join", { token })).error, /cancelled/);
});

test("guest access ends on its date, closes rooms, and can be given back", async () => {
  const { ana, join, world, work } = await lab();
  await ana("POST", "/rooms", { roomId: "optics", title: "Optics", edit: "e" });
  const gus = await join("guest", "Gus", { guestUntil: world.now + 3 * DAY });
  await ana("PATCH", "/rooms/optics", { grant: { memberId: gus.id, access: "view" } });
  assert.equal((await gus.call("POST", "/rooms/optics/pass")).access, "view");
  world.now += 3 * DAY;
  // The date alone is enough, before any job has run.
  const late = await gus.call("POST", "/rooms/optics/pass");
  assert.equal(late.status, 403);
  assert.match(late.error, /has ended/);
  assert.deepEqual(world.dropped.filter((d) => d === `optics:${gus.id}`).length, 0);
  await work();
  assert.deepEqual(world.dropped, [`optics:${gus.id}`]);
  const { entries } = await ana("GET", "/audit?action=member.access_ended");
  assert.equal(entries.length, 1);
  assert.equal(entries[0].actorName, "VimTex");
  await ana("PATCH", `/members/${gus.id}/end`, { endsAt: world.now + DAY });
  assert.equal((await gus.call("POST", "/rooms/optics/pass")).status, 200);
  world.now += DAY;
  await work();
  assert.equal(world.dropped.length, 2);
});

test("only guests get an end date, only from people who manage them", async () => {
  const { ana, join, world } = await lab();
  const ben = await join("member", "Ben");
  const gus = await join("guest", "Gus");
  const endsAt = world.now + DAY;
  assert.equal((await ana("PATCH", `/members/${ben.id}/end`, { endsAt })).status, 400);
  assert.equal((await ben.call("PATCH", `/members/${gus.id}/end`, { endsAt })).status, 403);
  assert.equal((await gus.call("PATCH", `/members/${gus.id}/end`, { endsAt: null })).status, 403);
  for (const bad of [world.now, "soon", 1.5, world.now + 9000 * DAY]) {
    assert.equal((await ana("PATCH", `/members/${gus.id}/end`, { endsAt: bad })).status, 400);
  }
  await ana("PATCH", `/members/${gus.id}/end`, { endsAt });
  await ana("PATCH", `/members/${gus.id}`, { role: "member" });
  world.now += 2 * DAY;
  assert.equal((await gus.call("GET", "/")).status, 200);
});

test("a narrower link rule reaches every room, even one that was unreachable", async () => {
  const { ana, world, work } = await lab();
  await ana("PATCH", "/", { settings: { defaultLinkPolicy: "edit" } });
  for (const id of ["room1", "room2"]) await ana("POST", "/rooms", { roomId: id, title: id, edit: "e" });
  world.down = true;
  await ana("PATCH", "/", { settings: { maxLinkPolicy: "view" } });
  await work();
  assert.deepEqual(world.links, { room1: "edit", room2: "edit" });
  world.down = false;
  world.now += 60_000;
  await work();
  assert.deepEqual(world.links, { room1: "view", room2: "view" });
  assert.equal((await ana("GET", "/")).settings.defaultLinkPolicy, "view");
  assert.equal((await ana("POST", "/rooms", { roomId: "room3", title: "3", edit: "e" })).status, 201);
});

test("an owner opening a restricted room is in the log, once", async () => {
  const { ana, join } = await lab();
  const ben = await join("member", "Ben");
  await ben.call("POST", "/rooms", { roomId: "draft", title: "Draft", edit: "e" });
  await ben.call("PATCH", "/rooms/draft", { defaultAccess: "none" });
  await ben.call("POST", "/rooms/draft/pass");
  await ana("POST", "/rooms/draft/pass");
  await ana("POST", "/rooms/draft/pass");
  const { entries } = await ana("GET", "/audit?action=room.opened_by_role");
  assert.deepEqual(entries.map((e) => e.actorName), ["Ana"]);
});

test("the log can be read for a span of days", async () => {
  const { ana, world } = await lab();
  const start = world.now;
  world.now += 5 * DAY;
  await ana("PATCH", "/", { name: "Optics lab" });
  const names = async (q) => (await ana("GET", `/audit?${q}`)).entries.map((e) => e.action);
  assert.deepEqual(await names(`since=${start + DAY}`), ["team.renamed"]);
  assert.deepEqual(await names(`until=${start + DAY}`), ["team.created"]);
});

test("a demoted person's admin invites and everyone's old sign-in links stop working", async () => {
  const { ana, browser, join } = await lab();
  const ben = await join("admin", "Ben");
  const cy = await join("member", "Cy");
  const { me } = await ana("GET", "");
  await ana("PATCH", `/members/${ben.id}`, { role: "owner" });
  const admin = await ana("POST", "/invites", { role: "admin" });
  const plain = await ana("POST", "/invites", { role: "member" });
  const byAna = await ana("POST", "/sign-in-links", { memberId: cy.id });
  await ben.call("PATCH", `/members/${me.id}`, { role: "member" });
  assert.match((await browser()("POST", "/join", { token: admin.token })).error, /cancelled/);
  assert.equal((await browser()("POST", "/join", { token: plain.token, name: "Di" })).status, 201);
  assert.equal((await browser()("POST", "/sign-in", { token: byAna.token })).status, 404);

  const before = await ben.call("POST", "/sign-in-links", { memberId: cy.id });
  await ben.call("PATCH", `/members/${cy.id}`, { role: "admin" });
  assert.equal((await browser()("POST", "/sign-in", { token: before.token })).status, 404);
});

test("whoever added a room can't raise their own access after it was lowered", async () => {
  const { ana, join } = await lab();
  const ben = await join("member", "Ben");
  await ben.call("POST", "/rooms", { roomId: "room1", edit: "e", title: "Proof" });
  const grant = (access) => ({ grant: { memberId: ben.id, access } });
  await ana("PATCH", "/rooms/room1", { defaultAccess: "view" });
  assert.equal((await ben.call("PATCH", "/rooms/room1", { title: "Mine" })).status, 200);
  await ana("PATCH", "/rooms/room1", grant("view"));
  assert.equal((await ben.call("PATCH", "/rooms/room1", grant("edit"))).status, 403);
  assert.equal((await ben.call("DELETE", "/rooms/room1")).status, 403);
  assert.equal((await ben.call("POST", "/rooms/room1/trash")).status, 403);
});

test("a rule narrowed while a room is being told still wins", async () => {
  const { ctx, ana, work, world } = await lab();
  await ana("POST", "/rooms", { roomId: "room1", edit: "e", title: "Proof", linkPolicy: "off" });
  const tell = ctx.rooms.setLinkPolicy;
  ctx.rooms.setLinkPolicy = async (...args) => {
    ctx.rooms.setLinkPolicy = tell;
    await ana("PATCH", "/", { settings: { maxLinkPolicy: "off" } });
    return tell(...args);
  };
  assert.equal((await ana("PATCH", "/rooms/room1", { linkPolicy: "edit" })).status, 200);
  await work();
  assert.equal(world.links.room1, "off");
  assert.equal((await ana("GET", "/rooms/room1")).room.linkPolicy, "off");
});
