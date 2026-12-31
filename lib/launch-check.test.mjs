// Every message of `npm run launch:check`, each brought about by breaking one
// thing in a small stand-in for the site and the room server.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { createRequire } from "node:module";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { WebSocketServer } from "ws";

process.env.ROOM_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "vimtex-launch-"));
process.env.ROOM_SECRET = "launch-test-room-secret";

const require = createRequire(import.meta.url);
const { createEditSecret, createViewToken } = require("../scripts/y-ws/room-auth.js");
const { upsertRoomMeta, hasEditAcl, readRoomMeta } = require("../scripts/y-ws/room-meta.js");
const { docs, setupWSConnection } = require("../scripts/y-ws/utils.js");
const { launchCheck, formatResult, readAddress } = await import("../scripts/launch-check.mjs");

/** The one thing broken in the current test. */
let broken = "";
/** Where the script holding the room server's address is served from. */
let lateScripts = "static/chunks";
const secrets = [process.env.ROOM_SECRET];
const servers = [];
let site;
let worker;
let elsewhere;

async function listen(handler) {
  const server = http.createServer(handler);
  servers.push(server);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { server, origin: `http://127.0.0.1:${server.address().port}` };
}

const json = (res, status, body) => {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
};

function roomApi(req, res, claim) {
  const [, room, what] = req.url.match(/^\/api\/rooms\/([\w-]+)\/(\w+)/) ?? [];
  if (what === "capabilities") {
    const edit = createEditSecret();
    const viewToken = createViewToken(room);
    secrets.push(edit, viewToken);
    if (claim) upsertRoomMeta(room, { editSecret: edit });
    return json(res, 200, { edit, viewToken: broken === "no-keys" ? undefined : viewToken });
  }
  if (what === "meta") return json(res, 200, { hasEditAcl: hasEditAcl(readRoomMeta(room)) });
  return json(res, 404, {});
}

before(async () => {
  const w = await listen((req, res) => {
    if (broken === "limit") {
      res.writeHead(429, { "content-type": "text/html" });
      return res.end("<h1>Error 1027</h1>");
    }
    if (broken === "no-secret") return json(res, 503, { error: "ROOM_SECRET is not configured." });
    if (req.url === "/healthz") {
      return json(res, 200, { service: "vimtex-collab", originsConfigured: broken !== "no-origins" });
    }
    return roomApi(req, res, true);
  });
  worker = w.origin;
  const wss = new WebSocketServer({ noServer: true });
  w.server.on("upgrade", (req, socket, head) => {
    const refuse = (status) => socket.end(`HTTP/1.1 ${status} No\r\nConnection: close\r\n\r\n`);
    if (broken === "ws-down") return refuse(500);
    if (broken === "wrong-origin" && req.headers.origin === site) return refuse(403);
    if (broken !== "any-origin" && req.headers.origin !== site) return refuse(403);
    wss.handleUpgrade(req, socket, head, (conn) => {
      const url = new URL(req.url, worker);
      const room = url.pathname.slice(1);
      if (broken === "silent") return;
      if (broken === "apart" && url.searchParams.has("edit")) {
        return setupWSConnection(conn, req, { docName: `${room}-${Math.random()}` });
      }
      if (broken === "view-dead" && url.searchParams.has("view")) return;
      if (broken === "view-edits" && url.searchParams.has("view")) {
        req.url = `/${room}?edit=${secrets.at(-2)}`;
      }
      if (broken === "forgets") {
        conn.on("close", () => setTimeout(() => docs.get(room)?.conns.size === 0 && docs.delete(room), 50));
      }
      setupWSConnection(conn, req);
    });
  });
  elsewhere = (await listen((req, res) => json(res, 200, { hello: "someone else" }))).origin;

  const s = await listen((req, res) => {
    if (req.url.startsWith("/api/rooms/")) {
      if (broken === "rewrite-down") return res.writeHead(502).end("bad gateway");
      return roomApi(req, res, broken !== "rewrite-elsewhere");
    }
    if (req.url === "/" && broken === "login") return res.writeHead(401).end("Log in to Vercel");
    if (req.url === "/" && broken === "moved") return res.writeHead(307, { location: `${elsewhere}/` }).end();
    if (req.url === "/" && broken === "not-us") return res.writeHead(404).end("DEPLOYMENT_NOT_FOUND");
    if (req.url === "/") {
      res.writeHead(200, {
        "x-content-type-options": "nosniff",
        "referrer-policy": "no-referrer",
        "content-security-policy": "frame-ancestors 'none'",
        ...(broken === "headers" ? {} : { "x-frame-options": "DENY" }),
      });
      const share = broken === "share-elsewhere" ? elsewhere : site;
      return res.end(
        `<title>VimTex</title><script src="/_next/static/chunks/a.js"></script>` +
          (broken === "no-pictures" ? "" : `<meta property="og:image" content="${share}/share"/>`) +
          `<link rel="icon" href="/icon"/><link rel="apple-touch-icon" href="/apple-icon"/>`,
      );
    }
    if (req.url.endsWith("/a.js")) return res.end(`load("${lateScripts}/b.js")`);
    if (req.url === `/_next/${lateScripts}/b.js`) {
      const built = broken === "built-elsewhere" ? "wss://old.workers.dev" : worker.replace("http", "ws");
      return res.end(broken === "built-without" ? "" : `let u="${built}"`);
    }
    if (req.url === "/welcome" || req.url === "/manual") {
      return res.writeHead(broken === "no-manual" && req.url === "/manual" ? 404 : 200).end();
    }
    if (broken === "picture-fails" && req.url === "/share") return res.writeHead(500).end();
    res.writeHead(200, { "content-type": "image/png" }).end("png");
  });
  site = s.origin;
});

after(() => servers.forEach((server) => (server.closeAllConnections(), server.close())));

async function run(problem, address = {}) {
  broken = problem;
  const results = await launchCheck({ site, worker, ...address, waits: { sync: 1_200, view: 300, leave: 300 } });
  const printed = results.map(formatResult).join("\n");
  for (const secret of secrets) assert.ok(!printed.includes(secret), "a secret was printed");
  return { results, failed: results.filter((r) => r.state === "fail"), printed };
}

test("a working pair passes every check", { timeout: 20_000 }, async () => {
  const { results, printed } = await run("");
  assert.equal(results.length, 12);
  assert.ok(results.every((r) => r.state === "ok"), printed);
});

test("the address is found, or missed, in scripts laid out as Vercel does", { timeout: 20_000 }, async () => {
  lateScripts = "static/immutable/chunks";
  try {
    const { failed, printed } = await run("");
    assert.deepEqual(failed, [], printed);
    assert.deepEqual((await run("built-without")).failed.map((r) => r.id), ["built-in"]);
  } finally {
    lateScripts = "static/chunks";
  }
});

const CASES = [
  ["limit", "worker", /free daily limit is used up/, /00:00 UTC/],
  ["no-secret", "worker", /no ROOM_SECRET/, /secret put ROOM_SECRET/],
  ["no-origins", "worker", /not been told which site/, /secret put ALLOWED_ORIGINS[^]*enter: http/],
  ["login", "site", /log in to Vercel/, /Deployment Protection/],
  ["moved", "site", /sends visitors on to/, /ALLOWED_ORIGINS/],
  ["not-us", "site", /status 404 but not with VimTex/, /Check the address/],
  ["headers", "headers", /missing its protection: x-frame-options\./, /next\.config/],
  ["no-pictures", "pictures", /does not name its icons/, /Redeploy/],
  ["share-elsewhere", "pictures", /which is not this site/, /NEXT_PUBLIC_APP_URL/],
  ["picture-fails", "pictures", /share picture does not load \(status 500\)/, /build log/],
  ["no-manual", "pages", /\/manual does not load \(status 404\)/, /Redeploy/],
  ["rewrite-down", "rewrite", /can't make a room \(status 502\)/, /ROOM_SERVICE_ORIGIN/],
  ["rewrite-elsewhere", "rewrite", /somewhere other than this room server/, /ROOM_SERVICE_ORIGIN/],
  ["no-keys", "rewrite", /gave no keys/, /deploy:collab/],
  ["built-elsewhere", "built-in", /built to connect to wss:\/\/old\.workers\.dev/, /redeploy/],
  ["built-without", "built-in", /without the room server's address/, /ROOM_SERVICE_ORIGIN/],
  ["wrong-origin", "origin", /does not list http/, /secret put ALLOWED_ORIGINS/],
  ["ws-down", "origin", /Live connections fail \(status 500\)/, /Logs/],
  ["any-origin", "strangers", /from any website/, /deploy:collab/],
  ["silent", "together", /note never arrives/, /Logs/],
  ["apart", "together", /did not get each other's text/, /Logs/],
  ["view-dead", "view-only", /does not show the note/, /ROOM_SECRET/],
  ["view-edits", "view-only", /can change the note/, /Take the site down/],
  ["forgets", "kept", /empty when someone came back/, /limit/],
];

for (const [problem, id, say, fix] of CASES) {
  test(`${problem}: says what is wrong and how to fix it`, { timeout: 20_000 }, async () => {
    const { failed, printed } = await run(problem);
    assert.deepEqual(failed.map((r) => r.id), [id], printed);
    assert.match(failed[0].say, say);
    assert.match(failed[0].fix, fix);
  });
}

test("wrong addresses: nobody there, somebody else, mixed up, not an address", { timeout: 20_000 }, async () => {
  const nobody = "http://127.0.0.1:9";
  assert.match((await run("", { worker: nobody })).failed[0].say, /Nothing answers/);
  assert.match((await run("", { site: nobody })).failed[0].say, /Nothing answers/);
  assert.match((await run("", { worker: elsewhere })).failed[0].say, /not the VimTex room server/);
  assert.match((await run("", { site: worker, worker: site })).failed[0].say, /not the VimTex room server/);
  assert.throws(() => readAddress("http://app.example", "site"), /starts with http:/);
  assert.throws(() => readAddress("not an address", "site"), /not a web address/);
  assert.equal(readAddress("app.vercel.app/welcome", "site"), "https://app.vercel.app");
});
