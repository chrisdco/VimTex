/** Macros and templates over the real Node server parts. */
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { library } from "./features/library.ts";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vimtex-library-"));
process.env.ROOM_DATA_DIR = path.join(dir, "rooms");
process.env.TEAM_CREATE_PER_MINUTE = "1000";
const { teamRequest } = await import("./node.ts");
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));

function browser() {
  let cookie = "";
  return async function call(method, url, body) {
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
  };
}

async function newTeam() {
  const ada = browser();
  const team = await ada("POST", "", { name: "Lab", myName: "Ada" });
  const join = async (role, name) => {
    const { token } = await ada("POST", `/${team.id}/invites`, { role });
    const call = browser();
    assert.equal((await call("POST", `/${team.id}/join`, { token, name })).status, 201);
    return (method, url, body) => call(method, `/${team.id}/library${url}`, body);
  };
  return {
    lib: (method, url, body) => ada(method, `/${team.id}/library${url}`, body),
    audit: async () => (await ada("GET", `/${team.id}/audit?action=library`)).entries,
    join,
  };
}

const R = { name: "R", args: 0, body: "\\mathbb{R}", note: "the reals" };
const NORM = { name: "norm", args: 1, body: "\\lVert #1\\rVert", note: "" };
const byName = (reply) => Object.fromEntries(reply.macros.map((m) => [m.name, m]));

test("guests read the library, members write it, others see nothing", async () => {
  const { lib, join } = await newTeam();
  const bo = await join("member", "Bo");
  const gus = await join("guest", "Gus");
  assert.equal((await bo("POST", "/macros", { macros: [R] })).status, 200);
  assert.equal((await gus("GET", "/macros")).macros[0].body, R.body);
  assert.equal((await gus("GET", "/versions")).versions.length, 1);
  assert.equal((await gus("POST", "/macros", { macros: [NORM] })).status, 403);
  assert.equal((await gus("DELETE", "/macros/R")).status, 403);
  assert.equal((await gus("POST", "/versions/1/restore")).status, 403);
  assert.equal((await gus("POST", "/templates", { title: "T", content: "x" })).status, 403);
  const { template } = await bo("POST", "/templates", { title: "T", content: "x" });
  assert.equal((await gus("GET", `/templates/${template.id}`)).content, "x\n");
  assert.equal((await gus("PATCH", `/templates/${template.id}`, { title: "U" })).status, 403);
  assert.equal((await gus("DELETE", `/templates/${template.id}`)).status, 403);
  const other = await newTeam();
  assert.equal((await other.lib("GET", `/templates/${template.id}`)).status, 404);
  assert.equal((await lib("GET", "/macros")).macros[0].changedBy, "Bo");
});

test("the server refuses macros that would break a note", async () => {
  const { lib } = await newTeam();
  const refused = async (macros, words) => {
    const reply = await lib("POST", "/macros", { macros });
    assert.equal(reply.status, 400);
    assert.match(reply.error, words);
  };
  await refused([], /no macro/);
  await refused([{ ...R, name: "R2" }], /letters only/);
  await refused([{ ...R, name: "begin" }], /part of LaTeX/);
  await refused([{ ...NORM, args: 0 }], /takes no arguments/);
  await refused([{ ...R, body: "\\def\\x{y}" }], /define other macros/);
  await refused([{ ...R, body: "\\mathbf{\\R}" }], /uses itself/);
  await refused(
    [
      { ...R, name: "a", body: "\\b" },
      { ...R, name: "b", body: "\\a" },
    ],
    /never end/,
  );
  const doubles = [..."abcdefghijklm"].map((name, i, all) => ({
    name,
    args: 0,
    body: all[i + 1] ? `\\${all[i + 1]}\\${all[i + 1]}` : "xy",
  }));
  await refused(doubles, /too long/);
  // One bad macro in a list saves none of them.
  assert.equal((await lib("GET", "/macros")).macros.length, 0);
});

test("a change made on an old copy is refused", async () => {
  const { lib, join } = await newTeam();
  const bo = await join("member", "Bo");
  const first = byName(await lib("POST", "/macros", { macros: [NORM] })).norm;
  await bo("POST", "/macros", { macros: [{ ...NORM, body: "|#1|", version: first.version }] });
  const late = await lib("POST", "/macros", { macros: [{ ...NORM, body: "x#1", version: first.version }] });
  assert.equal(late.status, 409);
  assert.match(late.error, /changed by Bo/);
  assert.equal((await lib("POST", "/macros", { macros: [NORM] })).status, 409);
});

test("a macro others use can't be deleted under them", async () => {
  const { lib } = await newTeam();
  await lib("POST", "/macros", { macros: [R, { name: "Rn", args: 0, body: "\\R^n" }] });
  const refused = await lib("DELETE", "/macros/R");
  assert.equal(refused.status, 409);
  assert.match(refused.error, /still used by \\Rn/);
  assert.equal((await lib("DELETE", "/macros/Rn")).status, 200);
  assert.equal((await lib("DELETE", "/macros/R")).macros.length, 0);
});

test("versions say who changed what, and going back is a version too", async () => {
  const { lib, join, audit } = await newTeam();
  const bo = await join("member", "Bo");
  await lib("POST", "/macros", { macros: [R, NORM] });
  const { norm } = byName(await lib("GET", "/macros"));
  await bo("POST", "/macros", {
    macros: [
      { ...NORM, body: "|#1|", version: norm.version },
      { name: "eps", args: 0, body: "\\varepsilon" },
    ],
  });
  await bo("DELETE", "/macros/R");
  // Saving the same thing again is not a change.
  const now = byName(await lib("GET", "/macros"));
  await lib("POST", "/macros", { macros: [{ ...NORM, body: "|#1|", version: now.norm.version }] });

  const { versions } = await lib("GET", "/versions");
  assert.deepEqual(versions.map((v) => [v.version, v.by]), [[3, "Bo"], [2, "Bo"], [1, "Ada"]]);
  const [, second] = versions;
  assert.deepEqual(
    second.changes.map((c) => [c.name, c.before?.body ?? null, c.after?.body ?? null]),
    [
      ["eps", null, "\\varepsilon"],
      ["norm", NORM.body, "|#1|"],
    ],
  );
  const back = await lib("POST", "/versions/1/restore");
  assert.equal(back.version, 4);
  assert.deepEqual(back.macros.map((m) => [m.name, m.body]), [["norm", NORM.body], ["R", R.body]]);
  assert.equal((await lib("POST", "/versions/9/restore")).status, 404);
  const undone = await lib("POST", "/versions/3/restore");
  assert.deepEqual(undone.macros.map((m) => m.name), ["eps", "norm"]);

  const [last] = await audit();
  assert.equal(last.action, "library.macros_restored");
  assert.deepEqual(last.detail, { version: 5, restored: 3, added: ["eps"], changed: ["norm"], removed: ["R"] });
});

test("templates can be saved, changed and deleted", async () => {
  const { lib, join } = await newTeam();
  const bo = await join("member", "Bo");
  assert.equal((await lib("POST", "/templates", { title: "Sheet", content: " " })).status, 400);
  assert.equal(
    (await lib("POST", "/templates", { title: "Sheet", content: "x".repeat(30_001) })).status,
    413,
  );
  const { template } = await lib("POST", "/templates", { title: "Sheet", content: "# {{course}}\r\n" });
  const { templates } = await bo("GET", "/templates");
  assert.deepEqual(templates, [template]);
  const changed = await bo("PATCH", `/templates/${template.id}`, {
    title: "Problem sheet",
    note: "Weekly",
    changedAt: template.changedAt,
  });
  assert.equal(changed.template.changedBy, "Bo");
  assert.equal(changed.template.createdBy, "Ada");
  assert.equal((await lib("GET", `/templates/${template.id}`)).content, "# {{course}}\n");
  assert.equal((await lib("PATCH", `/templates/${template.id}`, { title: "Old", changedAt: 1 })).status, 409);
  assert.equal((await bo("DELETE", `/templates/${template.id}`)).status, 200);
  assert.equal((await lib("GET", `/templates/${template.id}`)).status, 404);
});

test("every route that changes something needs library.write", () => {
  for (const route of library.routes) {
    assert.equal(route.can, route.method === "GET" ? "library.read" : "library.write");
  }
});
