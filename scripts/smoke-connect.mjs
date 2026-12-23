// Tokens, note text and webhooks against a running server, on either host:
//   TEAM_WEBHOOKS_ALLOW_LOCAL=1 npm run dev
//   node scripts/smoke-connect.mjs http://127.0.0.1:3001
// smoke-cf.mjs runs the same steps against the Worker.
import assert from "node:assert/strict";
import { createHmac, timingSafeEqual } from "node:crypto";
import http from "node:http";
import { pathToFileURL } from "node:url";

/** The check in docs/teams/webhooks.md. */
function verify(secret, headers, body) {
  const time = headers["webhook-timestamp"];
  if (Math.abs(Date.now() / 1000 - Number(time)) > 5 * 60) return false;
  const key = Buffer.from(secret.replace("whsec_", ""), "base64");
  const signed = `${headers["webhook-id"]}.${time}.${body}`;
  const expected = createHmac("sha256", key).update(signed).digest();
  return headers["webhook-signature"].split(" ").some((part) => {
    const given = Buffer.from(part.replace("v1,", ""), "base64");
    return given.length === expected.length && timingSafeEqual(given, expected);
  });
}

export async function smokeConnect(base) {
  const got = [];
  let answerWith = 200;
  const receiver = http.createServer((req, res) => {
    let body = "";
    req.on("data", (d) => (body += d));
    req.on("end", () => {
      got.push({ url: req.url, headers: req.headers, body });
      res.writeHead(answerWith, { location: "/elsewhere" }).end("private answer");
    });
  });
  await new Promise((done) => receiver.listen(0, "127.0.0.1", done));
  const address = `http://127.0.0.1:${receiver.address().port}/hook`;

  const call = async (headers, method, url, body) => {
    const res = await fetch(`${base}/api/teams${url}`, {
      method,
      headers,
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    const cookie = res.headers.get("set-cookie")?.split(";")[0];
    return { status: res.status, cookie, ...(await res.json()) };
  };
  const until = async (count) => {
    for (let i = 0; i < 100 && got.length < count; i += 1) await new Promise((r) => setTimeout(r, 100));
    assert.equal(got.length, count, "messages received");
  };

  try {
    const team = await call({ "x-vimtex-team": "1" }, "POST", "", { name: "Lab", myName: "Ada" });
    const ada = (method, url, body) =>
      call({ "x-vimtex-team": "1", cookie: team.cookie }, method, `/${team.id}${url}`, body);
    const { token } = await ada("POST", "/tokens", {
      name: "Smoke",
      scopes: ["room.list", "room.read", "room.add"],
      days: 7,
    });
    const script = (method, url, body) =>
      call({ authorization: `Bearer ${token}` }, method, `/${team.id}${url}`, body);

    const hook = { name: "Local", url: address, events: ["room.added"] };
    const { webhook, secret } = await ada("POST", "/webhooks", hook);
    assert.ok(webhook, "a local address is allowed only because this server says so");

    const text = "# Weekly\n\n$a^2 + b^2$ — čaj 🫖";
    const { room } = await script("POST", "/rooms", { title: "Weekly", text });
    assert.equal((await script("GET", `/rooms/${room.id}/text`)).text, text, "text comes back as sent");
    assert.equal((await script("DELETE", `/rooms/${room.id}`)).status, 403, "a token can't remove a room");

    await until(1);
    assert.ok(verify(secret, got[0].headers, got[0].body), "the signature checks out");
    assert.ok(!verify(secret, got[0].headers, got[0].body.replace("Weekly", "Other")));
    assert.ok(!got[0].body.includes("a^2"), "no note text");

    const fresh = await ada("POST", `/webhooks/${webhook.id}/secret`, {});
    assert.equal((await ada("POST", `/webhooks/${webhook.id}/test`, {})).delivery.status, "sent");
    assert.ok(verify(secret, got[1].headers, got[1].body), "the old secret still works");
    assert.ok(verify(fresh.secret, got[1].headers, got[1].body), "and so does the new one");

    answerWith = 302;
    const moved = (await ada("POST", `/webhooks/${webhook.id}/test`, {})).delivery;
    assert.match(moved.problem, /302.*not followed/);
    assert.equal(got.length, 3, "a redirect is not followed");

    answerWith = 500;
    await script("POST", "/rooms", { title: "Second" });
    await until(4);
    answerWith = 200;
    let sent;
    for (let i = 0; i < 80 && sent?.status !== "sent"; i += 1) {
      await new Promise((r) => setTimeout(r, 500));
      const { deliveries } = await ada("GET", `/webhooks/${webhook.id}/deliveries`);
      sent = deliveries.find((d) => d.id === got[3].headers["webhook-id"]);
    }
    assert.deepEqual([sent.status, sent.tries], ["sent", 2], "a failed message goes again by itself");
    assert.equal(got[4].headers["webhook-id"], got[3].headers["webhook-id"], "with the same id");
  } finally {
    receiver.close();
  }
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  await smokeConnect(process.argv[2] ?? "http://127.0.0.1:3001");
  console.log("smoke:connect passed");
}
