// Three people type, delete, move lines, go offline, ask, accept and undo in
// a random order. Every run is decided by its seed, so a failure can be run
// again: EDIT_SAFETY_SEED=123 npm run test:edits
import assert from "node:assert/strict";
import test from "node:test";
import { Room } from "../lib/room.mjs";
import { patch } from "../lib/model.mjs";

const RUNS = Number(process.env.EDIT_SAFETY_RUNS ?? 400);
const STEPS = 60;
const ONLY = process.env.EDIT_SAFETY_SEED;

function randomFrom(seed) {
  let a = seed * 2_654_435_761;
  const next = () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
  const below = (n) => Math.floor(next() * n);
  return { below, chance: (p) => next() < p, pick: (list) => list[below(list.length)] };
}

const START = [
  "# Limits", "Let x = 1 and y = 2", "", "\\begin{align}", "a &= b + 1", "c &= d + 2",
  "\\end{align}", "", "# Proof", "The cat sat here 🙂", "\\begin{align}", "e &= f",
  "\\end{align}", "So we are done",
].join("\n");
const WORDS = ["x", "y", "cat", "b", "d", "f", "1", "2", "done", "sat"];

const typedIn = (text) => new Set(text.match(/⟦\d+⟧/g));

/** What a model might send back: a few words changed, lines added or removed. */
function modelEdit(text, r) {
  const lines = text.split("\n");
  for (let n = 1 + r.below(3); n > 0; n -= 1) {
    const i = r.below(lines.length);
    const kind = r.below(6);
    if (kind === 0) lines.splice(i, 0, r.pick(["New step", "g &= h", ""]));
    else if (kind === 1) lines.splice(i, 1);
    else if (kind === 2) lines[i] += r.pick([".", " + 1", " (see above)"]);
    else {
      const word = r.pick(WORDS);
      lines[i] = lines[i].replace(word, r.pick(["z", "dog", "10", "\\alpha", ""]));
    }
  }
  return lines.join("\n");
}

async function run(seed) {
  const r = randomFrom(seed);
  const room = new Room(START, ["Ana", "Ben", "Cleo"]);
  const seen = { applied: 0, partly: 0, refused: 0, undone: 0 };
  /** Marks typed by people that nobody has knowingly removed. */
  const mustStay = new Set();
  const open = new Map();
  let mark = 0;

  /** Do something that may remove marks on purpose: those need not stay. */
  const removing = (person, act) => {
    const had = typedIn(person.text);
    act();
    const has = typedIn(person.text);
    for (const m of had) if (!has.has(m)) mustStay.delete(m);
  };

  try {
    for (let step = 0; step < STEPS; step += 1) {
      const person = r.pick(room.people);
      const { text } = person;
      const lines = text.split("\n");
      const action = r.below(12);

      if (action < 3) {
        // Type somewhere, but not inside someone's mark.
        const spots = [];
        for (let i = 0; i <= text.length; i += 1) {
          if (/⟦\d*$/.test(text.slice(Math.max(0, i - 8), i))) continue;
          if (/[\uDC00-\uDFFF]/.test(text[i] ?? "")) continue;
          spots.push(i);
        }
        const m = `⟦${(mark += 1)}⟧`;
        person.typeAt(r.pick(spots), r.pick(["", " ", "\n"]) + m);
        mustStay.add(m);
      } else if (action === 3) {
        const i = r.below(lines.length);
        const from = lines.slice(0, i).join("\n").length + (i > 0 ? 1 : 0);
        const length = Math.min(lines[i].length + 1, text.length - from);
        if (length > 0) removing(person, () => person.edit((t) => t.delete(from, length)));
      } else if (action === 4 && lines.length > 2) {
        // Move a line: cut and paste.
        const i = r.below(lines.length - 1);
        const [line] = lines.splice(i, 1);
        const from = lines.slice(0, i).join("\n").length + (i > 0 ? 1 : 0);
        const to = lines.slice(0, r.below(lines.length)).map((l) => l.length + 1).reduce((a, b) => a + b, 0);
        person.edit((t) => t.delete(from, line.length + 1));
        person.edit((t) => t.insert(to, `${line}\n`));
      } else if (action === 5) {
        person.online = !person.online;
      } else if (action === 6 && !open.has(person) && !person.pending) {
        const answer = person.ask();
        const after = modelEdit(text, r);
        const whole = r.chance(0.5) || !text;
        answer.say("Done.\n\n@@@");
        open.set(person, {
          answer,
          rest: (whole ? `@@@DOCUMENT\n${after}\n@@@END` : patch([text, after]).slice(7)).slice(3),
        });
      } else if (action === 7 && open.has(person)) {
        const { answer, rest } = open.get(person);
        open.delete(person);
        const cut = r.chance(0.2);
        answer.say(cut ? rest.slice(0, r.below(rest.length)) : rest);
        answer.end();
        await answer.done;
        if (cut) assert.equal(person.pending, null, "a cut answer was proposed");
      } else if (action >= 8 && action < 10 && person.pending) {
        const shown = person.pending;
        assert.equal(shown.before, text, "the review is about an old note");
        let result;
        removing(person, () => { result = person.accept(); });
        assert.equal(person.text, shown.after, "Accept gave something else than the review showed");
        assert.notEqual(person.accept()?.status, "applied", "the same edit went in twice");
        if (result.status === "nothing-left") {
          assert.equal(person.text, text);
          person.review.commitRejected(shown.messageId);
          seen.refused += 1;
          continue;
        }
        seen.applied += 1;
        if (result.leftOut > 0) seen.partly += 1;
        if (r.chance(0.4)) {
          person.undo();
          assert.equal(person.text, text, "undo did not give the note back");
          person.redo();
          assert.equal(person.text, shown.after, "redo did not give the edit back");
          if (r.chance(0.5)) {
            assert.equal(person.review.takeBack(person.note), "undone");
            assert.equal(person.text, text);
          }
          seen.undone += 1;
        }
      } else if (person.online) {
        room.deliver(person, r.chance(0.5) ? 1 + r.below(3) : Infinity);
      }
    }

    for (const person of room.people) person.online = true;
    room.sync();
    const [first, ...others] = room.people;
    for (const other of others) assert.equal(other.text, first.text, "people see different notes");
    const left = typedIn(first.text);
    for (const m of mustStay) assert.ok(left.has(m), `${m} was typed and is gone`);
    return seen;
  } finally {
    for (const { answer } of open.values()) {
      answer.stop();
      await answer.done;
    }
    room.close();
  }
}

test(`${ONLY ? `seed ${ONLY}` : `${RUNS} random rooms`}: nothing typed is lost, and Accept does what was shown`, async (t) => {
  process.setMaxListeners(0);
  const total = { applied: 0, partly: 0, refused: 0, undone: 0 };
  const seeds = ONLY ? [Number(ONLY)] : Array.from({ length: RUNS }, (_, i) => i + 1);
  for (const seed of seeds) {
    try {
      const seen = await run(seed);
      for (const key of Object.keys(total)) total[key] += seen[key];
    } catch (error) {
      error.message = `EDIT_SAFETY_SEED=${seed}: ${error.message}`;
      throw error;
    }
  }
  t.diagnostic(JSON.stringify(total));
  // A run where nothing ever happens would pass too.
  if (!ONLY) for (const key of Object.keys(total)) assert.ok(total[key] > 0, `no run had: ${key}`);
});
