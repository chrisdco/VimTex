// Tests a live site and room server from outside, the way visitors use them,
// and says in plain words what is wrong. Changes nothing except one test room,
// which expires after an hour.
//
//   npm run launch:check -- https://your-app.vercel.app https://vimtex-collab.you.workers.dev
import { randomBytes } from "node:crypto";
import { pathToFileURL } from "node:url";
import WebSocket from "ws";
import * as Y from "yjs";
import { WebsocketProvider } from "y-websocket";

const HTTP_MS = 15_000;
const WAITS = { sync: 10_000, view: 1_000, leave: 3_000 };
const STRANGER = "https://not-your-site.example";
const PUT_SECRET = (name) =>
  `npx wrangler secret put ${name} -c workers/collab/wrangler.jsonc --env production`;
const VERCEL_VARS = "Vercel > your project > Settings > Environment Variables";
const REDEPLOY = "then redeploy: Vercel only reads it while building";

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

class Problem extends Error {
  constructor(say, fix) {
    super(say);
    this.fix = fix;
  }
}

/** Origin of a pasted address, or a Problem. */
export function readAddress(raw, what) {
  let url;
  try {
    url = new URL(/^https?:\/\//i.test(raw ?? "") ? raw : `https://${raw}`);
  } catch {
    throw new Problem(`"${raw}" is not a web address.`, `Give the ${what} address, like https://name.example.`);
  }
  const local = ["localhost", "127.0.0.1"].includes(url.hostname);
  if (url.protocol === "http:" && !local) {
    throw new Problem(`The ${what} address starts with http://.`, "Use the https:// address.");
  }
  return url.origin;
}

async function get(url, init) {
  try {
    const res = await fetch(url, { ...init, signal: AbortSignal.timeout(HTTP_MS) });
    const body = Buffer.from(await res.arrayBuffer());
    let data = null;
    try {
      data = JSON.parse(body.toString());
    } catch {
      // Not JSON; callers look at the text.
    }
    return { status: res.status, headers: res.headers, url: res.url, body, text: body.toString(), data };
  } catch {
    return null;
  }
}

/** Status of a live-connection attempt: 101, a refusal's number, or null. */
function knock(workerWs, room, query, origin, ms) {
  return new Promise((resolve) => {
    const ws = new WebSocket(`${workerWs}/${room}?${new URLSearchParams(query)}`, { origin });
    const timer = setTimeout(() => {
      ws.terminate();
      resolve(null);
    }, ms);
    const done = (status) => {
      clearTimeout(timer);
      resolve(status);
    };
    ws.on("open", () => {
      done(101);
      ws.close();
    });
    ws.on("unexpected-response", (_req, res) => {
      done(res.statusCode);
      res.destroy();
    });
    ws.on("error", () => done(null));
  });
}

function join(workerWs, room, params, origin, ms) {
  class BrowserSocket extends WebSocket {
    constructor(url, protocols) {
      super(url, protocols, { origin });
    }
  }
  const doc = new Y.Doc();
  const provider = new WebsocketProvider(workerWs, room, doc, {
    params,
    WebSocketPolyfill: BrowserSocket,
    disableBc: true,
  });
  return {
    text: doc.getText("codemirror"),
    synced: () => until(() => provider.synced, ms),
    leave() {
      provider.destroy();
      doc.destroy();
    },
  };
}

async function until(test, ms) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (test()) return true;
    await sleep(50);
  }
  return test();
}

function attr(tag, name) {
  return tag.match(new RegExp(`${name}="([^"]*)"`))?.[1]?.replace(/&amp;/g, "&") ?? null;
}

/** Live-connection addresses built into the page's scripts. */
async function builtInSockets(site, html) {
  const seen = new Set();
  const found = new Set();
  let next = [...html.matchAll(/\/_next\/static\/[\w\-./~]+\.js/g)].map((m) => m[0]);
  while (next.length && seen.size < 150) {
    const batch = [...new Set(next)].filter((path) => !seen.has(path)).slice(0, 25);
    if (!batch.length) break;
    batch.forEach((path) => seen.add(path));
    const files = await Promise.all(batch.map((path) => get(site + path)));
    for (const file of files) {
      if (file?.status !== 200) continue;
      for (const m of file.text.matchAll(/["'`](wss?:\/\/[\w.\-:]+)\/?["'`]/g)) found.add(m[1]);
      // Vercel serves scripts whose name is a hash of their content from static/immutable.
      for (const m of file.text.matchAll(/static\/(?:immutable\/)?chunks\/[\w\-./~]+\.js/g)) next.push(`/_next/${m[0]}`);
    }
    next = next.filter((path) => !seen.has(path));
  }
  // The code's own fallback for a page rendered without a browser.
  found.delete("ws://localhost:3001");
  return [...found];
}

/**
 * Runs every check. A check that can't run because an earlier one failed is
 * skipped, so the first line marked FAIL is the thing to fix.
 */
export async function launchCheck({ site, worker, report = () => {}, waits = WAITS }) {
  const soon = (test) => until(test, waits.sync);
  const results = [];
  const passed = new Set();
  const workerWs = worker.replace(/^http/, "ws");
  const room = `check-${randomBytes(8).toString("hex")}`;
  let edit = null;
  let owner = null;
  let view = null;
  let home = null;

  async function check(id, label, needs, run) {
    const missing = needs.filter((need) => !passed.has(need));
    let result;
    if (missing.length) {
      result = { id, label, state: "skip" };
    } else {
      try {
        await run();
        passed.add(id);
        result = { id, label, state: "ok" };
      } catch (error) {
        const known = error instanceof Problem;
        result = {
          id,
          label,
          state: "fail",
          say: known ? error.message : "The check itself broke.",
          fix: known ? error.fix : "Run it again. If it repeats, the check needs mending.",
        };
      }
    }
    results.push(result);
    report(result);
  }

  await check("worker", "Room server answers", [], async () => {
    const res = await get(`${worker}/healthz`);
    if (!res) {
      throw new Problem(
        `Nothing answers at ${worker}.`,
        "Check the address against the one wrangler printed. If you never deployed it: npm run deploy:collab:production. A brand-new workers.dev address can take a few minutes.",
      );
    }
    if (res.status === 503 && /ROOM_SECRET/.test(res.text)) {
      throw new Problem("The room server is up but has no ROOM_SECRET, so it refuses everything.", PUT_SECRET("ROOM_SECRET"));
    }
    if (res.status === 429 || /error code: 1027|Error 1027/i.test(res.text)) {
      throw new Problem(
        "Cloudflare is refusing requests: the free daily limit is used up.",
        "It resets at 00:00 UTC. Check again then, or move the Worker to the paid plan.",
      );
    }
    if (res.data?.service !== "vimtex-collab") {
      throw new Problem(
        `Something answers at ${worker}, but it is not the VimTex room server (status ${res.status}).`,
        "Give the site address first and the Worker address second. The Worker address is the one wrangler printed.",
      );
    }
    if (!res.data.originsConfigured) {
      throw new Problem(
        "The room server has not been told which site may use it, so it refuses every browser.",
        `${PUT_SECRET("ALLOWED_ORIGINS")}\n and enter: ${site}`,
      );
    }
  });

  await check("site", "Home page loads", [], async () => {
    home = await get(`${site}/`);
    if (!home) {
      throw new Problem(`Nothing answers at ${site}.`, "Check the address in Vercel > your project > Domains, and that the last deployment finished.");
    }
    const landed = new URL(home.url);
    if (/(^|\.)vercel\.com$/.test(landed.hostname) || home.status === 401 || home.status === 403) {
      throw new Problem(
        "The site asks visitors to log in to Vercel.",
        "Use the address under Vercel > your project > Domains, not the long one of a single deployment. If that one asks too: Settings > Deployment Protection.",
      );
    }
    if (landed.origin !== site) {
      throw new Problem(
        `${site} sends visitors on to ${landed.origin}, and the room server compares addresses exactly.`,
        `Run this check with ${landed.origin}, and put that address in ALLOWED_ORIGINS.`,
      );
    }
    if (home.status !== 200 || !/<title>VimTex/.test(home.text)) {
      throw new Problem(`${site} answers with status ${home.status} but not with VimTex.`, "Check the address, and that the last deployment in Vercel finished without errors.");
    }
  });

  await check("headers", "Security headers", ["site"], async () => {
    const expected = {
      "x-frame-options": /^deny$/i,
      "x-content-type-options": /^nosniff$/i,
      "referrer-policy": /^no-referrer$/i,
      "content-security-policy": /frame-ancestors 'none'/i,
    };
    const missing = Object.keys(expected).filter((name) => !expected[name].test(home.headers.get(name) ?? ""));
    if (missing.length) {
      throw new Problem(
        `The home page is missing its protection: ${missing.join(", ")}.`,
        "They come from next.config.ts. Look for a proxy or a Vercel setting that changes headers, or an old deployment.",
      );
    }
  });

  await check("pictures", "Icons and share picture", ["site"], async () => {
    const tags = home.text.match(/<(?:meta|link)[^>]*>/g) ?? [];
    const share = attr(tags.find((tag) => tag.includes('"og:image"')) ?? "", "content");
    const icons = tags.filter((tag) => /rel="(icon|apple-touch-icon)"/.test(tag)).map((tag) => attr(tag, "href"));
    if (!share || icons.length < 2) {
      throw new Problem("The home page does not name its icons or share picture.", "Redeploy the current code.");
    }
    if (new URL(share, site).origin !== site) {
      throw new Problem(
        `Shared links take their picture from ${new URL(share, site).origin}, which is not this site.`,
        `Set NEXT_PUBLIC_APP_URL to ${site} in ${VERCEL_VARS}, ${REDEPLOY}.`,
      );
    }
    for (const [name, path] of [["share picture", share], ["icon", icons[0]], ["phone icon", icons[1]]]) {
      const res = await get(new URL(path, site));
      if (res?.status !== 200 || !res.headers.get("content-type")?.startsWith("image/")) {
        throw new Problem(`The ${name} does not load (status ${res?.status ?? "none"}).`, "Open the last deployment in Vercel and read its build log.");
      }
    }
  });

  await check("pages", "Welcome page and manual", ["site"], async () => {
    for (const path of ["/welcome", "/manual"]) {
      const res = await get(site + path);
      if (res?.status !== 200) {
        throw new Problem(`${path} does not load (status ${res?.status ?? "none"}).`, "Redeploy the current code.");
      }
    }
  });

  await check("rewrite", "Site reaches the room server", ["worker", "site"], async () => {
    const made = await get(`${site}/api/rooms/${room}/capabilities`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ includeViewToken: true }),
    });
    const there = await get(`${worker}/api/rooms/${room}/meta`);
    if (!there?.data?.hasEditAcl) {
      throw new Problem(
        made?.status === 200
          ? "The site keeps rooms somewhere other than this room server."
          : `The site can't make a room (status ${made?.status ?? "none"}).`,
        `Set ROOM_SERVICE_ORIGIN to ${worker} in ${VERCEL_VARS}, ${REDEPLOY}.`,
      );
    }
    edit = made?.data?.edit ?? null;
    owner = made?.data?.owner ?? null;
    view = made?.data?.viewToken ?? null;
    if (!edit || !view) {
      throw new Problem("The room server made a room but gave no keys to it.", "Deploy the Worker again: npm run deploy:collab:production");
    }
  });

  await check("built-in", "Pages connect to the right server", ["worker", "site"], async () => {
    const built = await builtInSockets(site, home.text);
    if (built.includes(workerWs)) return;
    throw new Problem(
      built.length
        ? `The site was built to connect to ${built.join(", ")}, not to this room server.`
        : "The site was built without the room server's address, so notes would never connect.",
      `In ${VERCEL_VARS}, set ROOM_SERVICE_ORIGIN to ${worker} and delete NEXT_PUBLIC_COLLAB_WS_URL if it is there, ${REDEPLOY}.`,
    );
  });

  await check("origin", "Room server lets this site in", ["rewrite"], async () => {
    const status = await knock(workerWs, room, { edit }, site, waits.sync);
    if (status === 101) return;
    if (status === 403) {
      throw new Problem(
        `The room server does not list ${site}, so every note stays at "Can't reach this room yet".`,
        `${PUT_SECRET("ALLOWED_ORIGINS")}\n and enter: ${site}\n (this replaces the old value; separate several with commas)`,
      );
    }
    throw new Problem(
      `Live connections fail (status ${status ?? "none"}).`,
      "Look at Cloudflare > Workers > vimtex-collab > Logs while running this again.",
    );
  });

  await check("strangers", "Room server keeps other sites out", ["rewrite"], async () => {
    if ((await knock(workerWs, room, { edit }, STRANGER, waits.sync)) === 101) {
      throw new Problem(
        "The room server accepts live connections from any website.",
        "Deploy the current Worker code: npm run deploy:collab:production",
      );
    }
  });

  const people = [];
  const enter = (params) => {
    const person = join(workerWs, room, params, site, waits.sync);
    people.push(person);
    return person;
  };
  try {
    await check("together", "Two people see each other's text", ["origin"], async () => {
      const [a, b] = [enter({ edit }), enter({ edit })];
      const joined = (await a.synced()) && (await b.synced());
      if (joined) {
        a.text.insert(0, "one ");
        await soon(() => b.text.toString() === "one ");
        b.text.insert(4, "two");
      }
      if (!joined || !(await soon(() => a.text.toString() === "one two" && b.text.toString() === "one two"))) {
        throw new Problem(
          joined ? "Two people joined one room but did not get each other's text." : "People get in, but the note never arrives.",
          "Deploy the Worker again: npm run deploy:collab:production. If it repeats, read Cloudflare > Workers > vimtex-collab > Logs.",
        );
      }
    });

    await check("view-only", "View link reads but can't edit", ["together"], async () => {
      const reader = enter({ view });
      if (!(await reader.synced()) || !(await soon(() => reader.text.toString() === "one two"))) {
        throw new Problem("A view link does not show the note.", "Was ROOM_SECRET changed a moment ago? Old view links stop working then. Run this again.");
      }
      reader.text.insert(0, "NO ");
      await sleep(waits.view);
      if (people[0].text.toString() !== "one two") {
        throw new Problem("Someone with a view link can change the note.", "Take the site down and deploy the current Worker code: npm run deploy:collab:production");
      }
    });

    await check("kept", "Text is still there after everyone leaves", ["view-only"], async () => {
      people.splice(0).forEach((person) => person.leave());
      await sleep(waits.leave);
      const later = enter({ edit });
      if (!(await later.synced()) || !(await soon(() => later.text.toString() === "one two"))) {
        throw new Problem("The note was empty when someone came back.", "Read Cloudflare > Workers > vimtex-collab > Logs. The free storage or write limit may be used up.");
      }
    });
  } finally {
    people.forEach((person) => person.leave());
    if (edit) {
      await get(`${worker}/api/rooms/${room}/meta`, {
        method: "PATCH",
        headers: { "content-type": "application/json", "x-vimtex-edit": edit, "x-vimtex-owner": owner ?? "" },
        body: JSON.stringify({ ttl: "1h" }),
      });
    }
  }
  return results;
}

export function formatResult({ label, state, say, fix }) {
  if (state === "ok") return `  ok    ${label}`;
  if (state === "skip") return `  -     ${label} (not checked: fix the above first)`;
  return `  FAIL  ${label}\n        ${say}\n        Fix: ${fix.replace(/\n/g, "\n       ")}`;
}

async function main() {
  const [siteArg, workerArg] = process.argv.slice(2);
  if (!siteArg || !workerArg) {
    console.error("Usage: npm run launch:check -- https://your-site https://your-worker");
    return 2;
  }
  let site;
  let worker;
  try {
    site = readAddress(siteArg, "site");
    worker = readAddress(workerArg, "Worker");
  } catch (error) {
    console.error(`${error.message} ${error.fix}`);
    return 2;
  }
  console.log(`Checking ${site} with rooms at ${worker}\n`);
  const results = await launchCheck({ site, worker, report: (result) => console.log(formatResult(result)) });
  const bad = results.filter((result) => result.state !== "ok").length;
  console.log(bad ? "\nNot ready. Fix the first FAIL, then run this again." : "\nReady: people can use it.");
  return bad ? 1 : 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  process.exit(await main());
}
