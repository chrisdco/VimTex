import assert from "node:assert/strict";
import test from "node:test";
import {
  buildMoveFile,
  buildRoomRows,
  cleanText,
  expiryLabel,
  filterRoomRows,
  isSafeRoomId,
  mergeMoveFile,
  normalizeLibrary,
  openedLabel,
  parseMoveFile,
  roomsToCsv,
  sortRoomRows,
} from "./room-library.ts";

const NOW = 1_800_000_000_000;
const DAY = 86_400_000;
const EDIT = "e".repeat(32);
const VIEW = "v".repeat(32);

const file = (rooms, extra = {}) =>
  JSON.stringify({
    format: "vimtex-rooms",
    version: 1,
    exportedAt: NOW - DAY,
    origin: "https://example.test",
    rooms,
    ...extra,
  });
const parsed = (rooms) => {
  const result = parseMoveFile(file(rooms), NOW);
  assert.equal(result.ok, true, result.error);
  return result.file;
};
const merge = (library, keys, rooms) =>
  mergeMoveFile(
    {
      library,
      keys,
      known: new Set([...Object.keys(library), ...Object.keys(keys)]),
    },
    parsed(rooms),
  );

test("joins the library, the recent list and the keys", () => {
  const rows = buildRoomRows({
    library: { aaaa: { title: "Waves", openedAt: 5, pinned: true } },
    recent: [{ id: "aaaa", at: 9 }, { id: "bbbb", at: 3 }],
    keys: { aaaa: { edit: EDIT, view: VIEW }, cccc: { view: VIEW } },
  });
  const by = Object.fromEntries(rows.map((r) => [r.id, r]));
  assert.equal(rows.length, 3);
  assert.equal(by.aaaa.openedAt, 9);
  assert.equal(by.aaaa.access, "edit");
  assert.equal(by.bbbb.access, "none");
  assert.equal(by.bbbb.label, "Untitled room");
  assert.equal(by.cccc.access, "view");
  assert.equal(by.cccc.openedAt, null);
  assert.equal(by.cccc.expiresAt, undefined);
});

test("search matches every word in name, title, id or access", () => {
  const rows = buildRoomRows({
    library: {
      aaaa: { title: "Wave equation", name: "Physics 2" },
      bbbb: { title: "Waves" },
    },
    recent: [],
    keys: { bbbb: { view: VIEW } },
  });
  const ids = (q) => filterRoomRows(rows, q).map((r) => r.id);
  assert.deepEqual(ids("wave PHYSICS"), ["aaaa"]);
  assert.deepEqual(ids("view only"), ["bbbb"]);
  assert.deepEqual(ids("  "), ["aaaa", "bbbb"]);
});

test("sorts pinned first, then by the chosen order", () => {
  const rows = buildRoomRows({
    library: {
      aaaa: { title: "Zeta", openedAt: 1, pinned: true },
      bbbb: { title: "note 10", openedAt: 2, expiresAt: null },
      cccc: { title: "Note 2", openedAt: 3, expiresAt: NOW + 9 },
      dddd: { title: "alpha", openedAt: 4, expiresAt: NOW + 1 },
    },
    recent: [],
    keys: {},
  });
  const ids = (sort) => sortRoomRows(rows, sort).map((r) => r.id).join();
  assert.equal(ids("opened"), "aaaa,dddd,cccc,bbbb");
  assert.equal(ids("title"), "aaaa,dddd,cccc,bbbb");
  assert.equal(ids("expiry"), "aaaa,dddd,cccc,bbbb");
});

test("labels time in plain words", () => {
  assert.equal(openedLabel(null, NOW), "Not opened yet");
  assert.equal(openedLabel(NOW - 5, NOW), "Just now");
  assert.equal(openedLabel(NOW - DAY, NOW), "1 day ago");
  assert.deepEqual(expiryLabel(NOW + 2 * DAY, NOW), {
    text: "Expires in 2 days",
    tone: "soon",
  });
  assert.equal(expiryLabel(NOW - 1, NOW).tone, "past");
  assert.equal(expiryLabel(null, NOW).text, "No expiry");
  assert.equal(expiryLabel(undefined, NOW).text, "Expiry not known");
});

test("room ids that are also object property names are refused", () => {
  assert.equal(isSafeRoomId("__proto__"), false);
  assert.equal(isSafeRoomId("constructor"), false);
  assert.equal(isSafeRoomId("ab"), false);
  assert.equal(isSafeRoomId("0123456789abcdef"), true);
  const library = normalizeLibrary(
    JSON.parse('{"__proto__":{"title":"x"},"good":{"title":"ok","pinned":1}}'),
  );
  assert.deepEqual(library, { good: { title: "ok" } });
});

test("names lose control and text-direction characters", () => {
  assert.equal(cleanText("  a\u0000\n b\u202e c  ", 80), "a b c");
  assert.equal(cleanText("abcdef", 3), "abc");
});

test("the CSV holds no keys and no live formulas", () => {
  const rows = buildRoomRows({
    library: { aaaa: { title: '=HYPERLINK("x")', expiresAt: null } },
    recent: [],
    keys: { aaaa: { edit: EDIT, view: VIEW } },
  });
  const csv = roomsToCsv(rows);
  assert.ok(csv.includes(`"'=HYPERLINK(""x"")"`));
  assert.ok(csv.includes('"never"'));
  assert.ok(!csv.includes(EDIT) && !csv.includes(VIEW));
});

test("a move file round-trips", () => {
  const library = {
    aaaa: { title: "Waves", name: "Mine", pinned: true, openedAt: 7, expiresAt: null },
    bbbb: { openedAt: 8 },
  };
  const keys = { aaaa: { edit: EDIT }, bbbb: { view: VIEW } };
  const rows = buildRoomRows({ library, recent: [], keys });
  const text = JSON.stringify(
    buildMoveFile({ rows, keys, origin: "https://example.test", now: NOW }),
  );
  const result = parseMoveFile(text, NOW);
  assert.equal(result.ok, true);
  const merged = mergeMoveFile(
    { library: {}, keys: {}, known: new Set() },
    result.file,
  );
  assert.deepEqual(merged.library, library);
  assert.deepEqual(merged.keys, keys);
  assert.equal(merged.added.length, 2);
});

test("a bad file is refused as a whole", () => {
  const good = { id: "aaaa", edit: EDIT };
  const bad = {
    "not json": "{",
    "other json": "[]",
    "wrong format": file([good], { format: "x" }),
    "newer version": file([good], { version: 2 }),
    "extra field": file([good], { script: 1 }),
    "script address": file([good], { origin: "javascript:alert(1)" }),
    "address with a path": file([good], { origin: "https://a.test/x" }),
    "no rooms": file([]),
    "not a list": file({}),
    "id with a slash": file([good, { id: "../x" }]),
    "prototype id": file([good]).replace('"aaaa"', '"__proto__"'),
    "short key": file([{ id: "aaaa", edit: "abc" }]),
    "key with a hash": file([{ id: "aaaa", edit: `${EDIT}#&view=1` }]),
    "extra room field": file([{ ...good, html: "x" }]),
    "title type": file([{ ...good, title: 4 }]),
    "long name": file([{ ...good, name: "n".repeat(81) }]),
    "negative date": file([{ ...good, openedAt: -1 }]),
    "twice": file([good, good]),
    "too many": file(Array.from({ length: 1001 }, (_, i) => ({ id: `room${i}` }))),
    "too large": " ".repeat(1_000_001),
  };
  for (const [name, text] of Object.entries(bad)) {
    const result = parseMoveFile(text, NOW);
    assert.equal(result.ok, false, name);
    assert.ok(result.error.endsWith("."), name);
  }
});

test("a date in the future does not pin a room to the top", () => {
  assert.equal(parsed([{ id: "aaaa", openedAt: NOW * 2 }]).rooms[0].openedAt, NOW);
});

test("merging never replaces a key or a private name already here", () => {
  const other = "x".repeat(32);
  const result = merge(
    { aaaa: { name: "Mine", title: "Old", openedAt: 5, expiresAt: 50 } },
    { aaaa: { edit: EDIT } },
    [
      {
        id: "aaaa",
        edit: other,
        view: VIEW,
        name: "Theirs",
        title: "New",
        openedAt: 9,
        expiresAt: null,
        pinned: true,
      },
    ],
  );
  assert.deepEqual(result.keys.aaaa, { edit: EDIT, view: VIEW });
  assert.deepEqual(result.library.aaaa, {
    openedAt: 5,
    title: "Old",
    name: "Mine",
    pinned: true,
    expiresAt: 50,
  });
  assert.deepEqual(result.conflicts, ["aaaa"]);
  assert.deepEqual(result.updated, ["aaaa"]);
});

test("an older file fills gaps but does not undo newer facts", () => {
  const result = merge(
    { aaaa: { title: "New", openedAt: 9, expiresAt: 90 } },
    {},
    [{ id: "aaaa", title: "Old", openedAt: 5, expiresAt: 50, edit: EDIT, view: VIEW }],
  );
  assert.equal(result.library.aaaa.title, "New");
  assert.equal(result.library.aaaa.expiresAt, 90);
  assert.deepEqual(result.keys.aaaa, { edit: EDIT, view: VIEW });
});

test("a file cannot lock someone out of a view-only room", () => {
  const result = merge({ aaaa: {} }, { aaaa: { view: VIEW } }, [
    { id: "aaaa", edit: "bogusbogus1" },
  ]);
  assert.deepEqual(result.keys.aaaa, { view: VIEW });
  assert.deepEqual(result.keptViewOnly, ["aaaa"]);
  assert.deepEqual(result.updated, []);
});

test("a file cannot relabel a room or make it look expired", () => {
  const mine = { title: "My thesis", openedAt: NOW - DAY, expiresAt: null };
  const result = merge({ thesis01: mine }, { thesis01: { edit: EDIT } }, [
    { id: "thesis01", title: "Old test, delete me", expiresAt: 1, openedAt: 9e15 },
  ]);
  assert.deepEqual(result.library.thesis01, mine);
  assert.deepEqual(result.unchanged, ["thesis01"]);
});

test("importing the same file twice changes nothing", () => {
  const rooms = [{ id: "aaaa", title: "T", edit: EDIT, openedAt: 5 }, { id: "bbbb" }];
  const first = merge({}, {}, rooms);
  const second = merge(first.library, first.keys, rooms);
  assert.deepEqual(second.unchanged, ["aaaa", "bbbb"]);
  assert.deepEqual(second.library, first.library);
});
