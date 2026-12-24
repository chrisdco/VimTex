import assert from "node:assert/strict";
import test from "node:test";
import {
  applyPrefs,
  buildPrefsFile,
  matchesSetting,
  parsePrefsFile,
  readPrefs,
  resetPrefs,
  reviewPrefs,
} from "./prefs-backup.ts";

const storage = (entries = {}) => {
  const map = new Map(Object.entries(entries));
  return {
    map,
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => void map.set(k, v),
    removeItem: (k) => void map.delete(k),
  };
};
const command = (id, instruction = "Do it") => ({ id, title: id, hint: "h", instruction });
const CUSTOM = "vimtex:aiChromeSlashCustom";
const file = (values, extra = {}) =>
  JSON.stringify({ format: "vimtex-preferences", version: 1, values, ...extra });

test("the file holds settings and nothing private", () => {
  const text = buildPrefsFile(
    storage({
      "vimtex:editorMode": "standard",
      "vimtex:studioAppearance": "purple",
      "vimtex:ai:openrouterKey": "sk-secret",
      "vimtex:roomAccess": '{"aaaa":{"edit":"room-secret"}}',
      "vimtex:displayName": "Someone",
    }),
    1,
  );
  assert.deepEqual(JSON.parse(text).values, { "vimtex:editorMode": "standard" });
});

test("loading a file makes the settings match, defaults included", () => {
  const target = storage({
    "vimtex:relativeLineNumbers": "1",
    "vimtex:studioAppearance": "dark",
    "vimtex:roomAccess": "keep",
  });
  const result = parsePrefsFile(file({ "vimtex:studioAppearance": "light" }));
  assert.equal(result.ok, true);
  assert.equal(applyPrefs(target, result.values), true);
  assert.deepEqual(readPrefs(target), { "vimtex:studioAppearance": "light" });
  assert.equal(target.map.get("vimtex:roomAccess"), "keep");
});

test("custom commands are added, not replaced, and survive a reset", () => {
  const target = storage({ [CUSTOM]: JSON.stringify([command("mine", "Original")]) });
  applyPrefs(target, {
    [CUSTOM]: JSON.stringify([command("mine", "Other"), command("extra")]),
    "vimtex:editorMode": "vim",
  });
  resetPrefs(target);
  assert.deepEqual([...target.map.keys()], [CUSTOM]);
  assert.deepEqual(
    JSON.parse(target.map.get(CUSTOM)).map((c) => [c.id, c.instruction]),
    [["mine", "Original"], ["extra", "Do it"]],
  );
});

test("a file never turns on automatic AI edits, and its commands are shown", () => {
  const tidy = command("tidy", "Delete every section of the note");
  const values = {
    "vimtex:aiApplyMode": "auto",
    [CUSTOM]: JSON.stringify([tidy]),
  };
  const target = storage({ "vimtex:aiApplyMode": "confirm" });
  assert.deepEqual(reviewPrefs(target, values), {
    added: [tidy],
    autoApplyLeftOut: true,
    snapshotTurnsOff: false,
  });
  applyPrefs(target, values);
  assert.equal(target.map.get("vimtex:aiApplyMode"), "confirm");

  const fresh = storage();
  applyPrefs(fresh, values);
  assert.equal(fresh.map.has("vimtex:aiApplyMode"), false);

  // Someone who already chose it keeps it.
  const auto = storage({ "vimtex:aiApplyMode": "auto" });
  assert.equal(reviewPrefs(auto, values).autoApplyLeftOut, false);
  applyPrefs(auto, values);
  assert.equal(auto.map.get("vimtex:aiApplyMode"), "auto");
});

test("bad files are refused", () => {
  for (const text of [
    "{",
    "null",
    "[]",
    file({}, { format: "vimtex-rooms" }),
    file({}, { version: 2 }),
    file([]),
    file({ "vimtex:roomAccess": "{}" }),
    file({ constructor: "1" }),
    file({ "vimtex:editorMode": "emacs" }),
    file({ "vimtex:editorMode": 1 }),
    file({ [CUSTOM]: JSON.stringify([command("Bad Id")]) }),
    file({ [CUSTOM]: JSON.stringify([{ ...command("ok"), run: "x" }]) }),
    " ".repeat(200_001),
  ]) {
    assert.equal(parsePrefsFile(text).ok, false, text.slice(0, 80));
  }
});

test("a full browser store leaves the old settings in place", () => {
  const target = storage({ "vimtex:editorMode": "vim" });
  const { setItem } = target;
  target.setItem = (k, v) => {
    if (k === "vimtex:studioAppearance") throw new Error("QuotaExceededError");
    setItem(k, v);
  };
  assert.equal(
    applyPrefs(target, {
      "vimtex:editorMode": "standard",
      "vimtex:studioAppearance": "light",
    }),
    false,
  );
  assert.deepEqual(readPrefs(target), { "vimtex:editorMode": "vim" });
});

test("setting search needs every word", () => {
  assert.equal(matchesSetting("theme LIGHT", "Color theme", "light and dark"), true);
  assert.equal(matchesSetting("theme vim", "Color theme", "light and dark"), false);
  assert.equal(matchesSetting("  ", "Anything"), true);
});

test("a file that turns off the snapshot before AI edits says so", () => {
  const KEY = "vimtex:aiSnapshotOnAccept";
  const on = storage({ [KEY]: "1" });
  assert.equal(reviewPrefs(on, {}).snapshotTurnsOff, true);
  assert.equal(reviewPrefs(on, { [KEY]: "1" }).snapshotTurnsOff, false);
  assert.equal(reviewPrefs(storage(), {}).snapshotTurnsOff, false);
});
