import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { activityKinds, describeEntry, entriesToCsv } from "./activity.ts";

const entry = (action, detail = {}, more = {}) => ({
  id: 1, at: 0, actorId: "m1", actorName: "Ana", action, target: "m2", detail, ...more,
});

test("events read as sentences", () => {
  assert.equal(
    describeEntry(entry("member.role_changed", { name: "Ben", from: "member", to: "admin" })),
    "Ana made Ben an admin (was a member).",
  );
  assert.equal(
    describeEntry(entry("room.shared", { title: "Optics", name: "Ben", access: "none" })),
    "Ana stopped sharing “Optics” with Ben.",
  );
  assert.equal(
    describeEntry(entry("team.setting_changed", { setting: "maxLinkPolicy", to: "view" })),
    "Ana set the most any room link may allow to view only.",
  );
  assert.equal(
    describeEntry(entry("invite.created", { role: "guest", maxUses: 12, note: "Tuesday class" })),
    "Ana made an invite link for up to 12 guests, called “Tuesday class”.",
  );
});

test("an event without a sentence still reads well", () => {
  assert.equal(describeEntry(entry("robot.created", { name: "CI" })), "Ana created robot “CI”.");
  assert.equal(describeEntry(entry("library.macro_deleted")), "Ana deleted library macro.");
  assert.equal(describeEntry(entry("constructor")), "Ana did this: constructor.");
  assert.equal(describeEntry(entry("team.setting_changed", { setting: "keepDays" })), "Ana changed the setting keep days.");
});

test("every event a feature records has its own sentence", () => {
  const known = fs.readFileSync(new URL("./activity.ts", import.meta.url), "utf8");
  for (const name of fs.readdirSync(new URL("./server/features/", import.meta.url)).map((f) => f.replace(".ts", ""))) {
    const code = fs.readFileSync(new URL(`./server/features/${name}.ts`, import.meta.url), "utf8");
    for (const [, action] of code.matchAll(/action: (?:self \? )?"([a-z_]+\.[a-z_]+)"/g)) {
      if (action === "webhook.test") continue; // Sent, never logged.
      assert.ok(known.includes(`"${action}":`), `${action} has no sentence`);
    }
  }
});

test("kinds include ones no page knows about", () => {
  const kinds = activityKinds([entry("api_token.created")]);
  assert.ok(kinds.some((k) => k.id === "api_token" && k.label === "Api token"));
  assert.ok(kinds.some((k) => k.id === "room" && k.label === "Rooms"));
});

test("a name can't become a spreadsheet formula", () => {
  const csv = entriesToCsv([
    entry("member.left", {}, { actorName: '=HYPERLINK("http://x")' }),
    entry("member.left", {}, { actorName: " +1" }),
  ]);
  const lines = csv.split("\r\n");
  assert.match(lines[1], /,"'=HYPERLINK\(""http:\/\/x""\)","'=HYPERLINK/);
  assert.match(lines[2], /,"' \+1"/);
});
