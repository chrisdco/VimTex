import assert from "node:assert/strict";
import test from "node:test";
import { linkRuleAllowed, whatMoveChanges, whoCanOpen } from "./room-words.ts";

test("the move says what happens to links and embeds under each rule", () => {
  assert.match(whatMoveChanges("off").join(" "), /Every edit link and view link stops.*Embeds.*stop/);
  assert.match(whatMoveChanges("view").join(" "), /Edit links stop.*View-only links and embeds keep/);
  assert.match(whatMoveChanges("edit").join(" "), /keep working/);
  assert.doesNotMatch(whatMoveChanges("edit").join(" "), /disconnected|stop working/);
});

test("a rule can't open more than the team allows", () => {
  assert.equal(linkRuleAllowed("edit", "view"), false);
  assert.equal(linkRuleAllowed("view", "view"), true);
  assert.equal(linkRuleAllowed("off", "off"), true);
});

test("who can open the room follows its setting for members", () => {
  assert.match(whoCanOpen("edit", "Lab"), /^Every member of Lab can edit/);
  assert.match(whoCanOpen("view", "Lab"), /can read this room/);
  assert.match(whoCanOpen("none", "Lab"), /^Owners and admins of Lab/);
});
