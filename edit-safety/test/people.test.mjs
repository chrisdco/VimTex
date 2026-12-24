// What happens to a shared note when an AI edit and people's typing meet.
// Each test is one moment that happens in a real room.
import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { applyResolvedEdit, LiveAiEdit } from "../../lib/ai-live-edit.ts";
import { Room } from "../lib/room.mjs";
import { patch } from "../lib/model.mjs";

const NOTE = "# Notes\nx = 1\ny = 2\n\nThe cat sat here.\nEnd";
let rooms = [];
const open = (...args) => {
  const room = new Room(...args);
  rooms.push(room);
  return [room, ...room.people];
};
afterEach(() => {
  for (const room of rooms) room.close();
  rooms = [];
});

/** Everyone has the same text, and it is this text. */
function everyoneHas(room, text) {
  room.sync();
  for (const person of room.people) assert.equal(person.text, text, person.name);
}

describe("while the AI is answering", () => {
  it("keeps what someone types elsewhere", async () => {
    const [room, ana, ben] = open(NOTE);
    const answer = ana.ask();
    answer.say("Done.\n\n@@@PATCH\n@@@FIND\nx = 1\n");
    ben.typeAt(0, "Ben was here\n");
    ben.typeAfter("End", ", really");
    room.sync();
    answer.say("@@@THEN\nx = 3\n@@@END");
    answer.end();
    await answer.done;
    assert.equal(ana.pending.before, ana.text, "the review shows the note as it is now");
    ana.accept();
    everyoneHas(room, `Ben was here\n${NOTE.replace("x = 1", "x = 3")}, really`);
  });

  it("does not touch a line that someone changed", async () => {
    const [room, ana, ben] = open(NOTE);
    const answer = ana.ask();
    ben.change("x = 1", "x = 15");
    room.sync();
    answer.say(patch(["x = 1", "x = 2"]));
    answer.end();
    await answer.done;
    assert.deepEqual(ana.states, ["changed"]);
    assert.equal(ana.pending.changes[0].now, "x = 15");
    assert.equal(ana.accept().status, "nothing-left");
    everyoneHas(room, NOTE.replace("x = 1", "x = 15"));
  });

  it("Stop leaves the note alone and proposes nothing", async () => {
    const [room, ana] = open(NOTE);
    const answer = ana.ask();
    answer.say("Done.\n\n@@@PATCH\n@@@FIND\nx = 1");
    answer.stop();
    assert.equal((await answer.done).failed, "AbortError");
    assert.equal(ana.pending, null);
    everyoneHas(room, NOTE);
  });

  it("a lost connection proposes nothing", async () => {
    const [room, ana] = open(NOTE);
    const answer = ana.ask();
    answer.say("Done.\n\n@@@PATCH\n@@@FIND\nx = 1\n@@@THEN\nx = ");
    await new Promise((resolve) => setTimeout(resolve));
    answer.loseConnection();
    assert.equal((await answer.done).message, "network error");
    assert.equal(ana.pending, null);
    everyoneHas(room, NOTE);
  });

  it("an answer cut off at any letter gives the whole edit or none", async () => {
    const forms = [
      patch(["x = 1", "x = 31415"], ["The cat", "The big dog"]),
      patch(["x = 1", "x = 31415"], ["The cat", "The big dog"]).replace("@@@PATCH\n", ""),
      `Done.\n\n@@@DOCUMENT\n${NOTE.replace("x = 1", "x = 31415").replace("The cat", "The big dog")}\n@@@END`,
    ];
    const whole = NOTE.replace("x = 1", "x = 31415").replace("The cat", "The big dog");
    for (const full of forms) {
      for (let cut = 1; cut < full.length; cut += 1) {
        const [, ana] = open(NOTE, ["Ana"]);
        const answer = ana.ask();
        answer.say(full.slice(0, cut));
        answer.end();
        await answer.done;
        assert.equal(ana.pending, null, `cut after ${JSON.stringify(full.slice(0, cut).slice(-20))}`);
      }
      const [, ana] = open(NOTE, ["Ana"]);
      const answer = ana.ask();
      answer.say(full);
      answer.end();
      await answer.done;
      assert.equal(ana.pending.after, whole);
    }
  });

  it("Ask and Plan never propose, whatever the model says", async () => {
    for (const mode of ["ask", "plan", "coach"]) {
      const [room, ana] = open(NOTE);
      const answer = ana.ask({ mode });
      answer.say(patch(["x = 1", "x = 2"]));
      answer.end();
      await answer.done;
      assert.equal(ana.pending, null, mode);
      everyoneHas(room, NOTE);
    }
  });
});

describe("while the review is open", () => {
  it("the review follows the note", () => {
    const [room, ana, ben] = open(NOTE);
    ana.propose(NOTE.replace("cat", "dog"));
    ben.typeAt(0, "New first line\n");
    room.sync();
    assert.equal(ana.pending.before, ana.text);
    assert.equal(ana.pending.changes[0].line, 6);
    ana.accept();
    everyoneHas(room, `New first line\n${NOTE.replace("cat", "dog")}`);
  });

  it("keeps both when someone edits another part of the same line, and says so", () => {
    const [room, ana, ben] = open(NOTE);
    ana.propose(NOTE.replace("cat", "dog"));
    ben.change("here.", "here all day.");
    room.sync();
    assert.equal(ana.pending.changes[0].near, true);
    ana.accept();
    everyoneHas(room, NOTE.replace("cat sat here.", "dog sat here all day."));
  });

  it("does not mix two versions of one number or word", () => {
    // [the AI's change, someone's typing right against it]
    const cases = [
      ["x = 1", "x = 2", (p) => p.typeAfter("x = 1", "5")],
      ["x = 1", "x = 2", (p) => p.typeAfter("x = ", "3")],
      ["x = 1", "x = 2", (p) => p.typeAfter("x = 1", ".5")],
      ["cat", "cart", (p) => p.typeAfter("cat", "tle")],
      ["cat", "cot", (p) => p.change("cat", "cut")],
    ];
    for (const [from, to, typing] of cases) {
      const [room, ana, ben] = open(NOTE);
      ana.propose(NOTE.replace(from, to));
      typing(ben);
      room.sync();
      const typed = ben.text;
      assert.deepEqual(ana.states, ["changed"], typed);
      assert.equal(ana.accept().status, "nothing-left");
      everyoneHas(room, typed);
    }
  });

  it("does not bring back text that someone removed", () => {
    const [room, ana, ben] = open(NOTE);
    ana.propose(NOTE.replace("The cat sat", "The big dog sat"));
    ben.change("The cat sat here.\n", "");
    room.sync();
    assert.deepEqual(ana.states, ["gone"]);
    ana.accept();
    everyoneHas(room, NOTE.replace("The cat sat here.\n", ""));
  });

  it("does not add to a part that someone removed", () => {
    const text = "# A\none\ntwo\n\n# B\nthree";
    const [room, ana, ben] = open(text);
    ana.propose("# A\none\nmore\ntwo\n\n# B\nthree");
    ben.change("one\ntwo\n", "");
    room.sync();
    assert.deepEqual(ana.states, ["gone"]);
    ana.accept();
    everyoneHas(room, "# A\n\n# B\nthree");
  });

  it("follows a line that was moved", () => {
    const [room, ana, ben] = open(NOTE);
    ana.propose(NOTE.replace("cat", "dog"));
    ben.change("The cat sat here.\n", "");
    ben.typeAt(0, "The cat sat here.\n");
    room.sync();
    assert.equal(ana.pending.changes[0].moved, true);
    ana.accept();
    everyoneHas(room, `The dog sat here.\n${NOTE.replace("The cat sat here.\n", "")}`);
  });

  it("does not take another copy of the line for the one that was removed", () => {
    const text = "\\begin{align}\na\n\\end{align}\n\n\\begin{align}\nb\n\\end{align}";
    const [room, ana, ben] = open(text);
    ana.propose(text.replace("\\end{align}", "\\end{align*}"));
    ben.change("a\n\\end{align}\n", "");
    room.sync();
    assert.deepEqual(ana.states, ["gone"]);
    const typed = ben.text;
    ana.accept();
    everyoneHas(room, typed);
  });

  it("changes the right one when the line now appears twice", () => {
    const [room, ana, ben] = open(NOTE);
    ana.propose(NOTE.replace("cat", "dog"));
    ben.typeAt(0, "The cat sat here.\n");
    room.sync();
    ana.accept();
    everyoneHas(room, `The cat sat here.\n${NOTE.replace("cat", "dog")}`);
  });

  it("does not guess when a moved line was pasted twice", () => {
    const [room, ana, ben] = open(NOTE);
    ana.propose(NOTE.replace("cat", "dog"));
    ben.change("The cat sat here.\n", "");
    ben.typeAt(0, "The cat sat here.\nThe cat sat here.\n");
    room.sync();
    assert.deepEqual(ana.states, ["twice"]);
    const typed = ben.text;
    ana.accept();
    everyoneHas(room, typed);
  });

  it("is offered again when someone puts the text back", () => {
    const [room, ana, ben] = open(NOTE);
    ana.propose(NOTE.replace("cat", "dog"));
    ben.change("cat", "bird");
    room.sync();
    assert.deepEqual(ana.states, ["changed"]);
    ben.undo();
    room.sync();
    assert.deepEqual(ana.states, ["ready"]);
    ana.accept();
    everyoneHas(room, NOTE.replace("cat", "dog"));
  });

  it("still knows where to add text after an undo and a redo around it", () => {
    const [room, ana, ben] = open("one\ntwo");
    ana.propose("one\nnew\ntwo");
    ben.edit((t) => t.delete(0, t.length));
    room.sync();
    assert.deepEqual(ana.states, ["gone"]);
    ben.undo();
    room.sync();
    assert.deepEqual(ana.states, ["ready"]);
    ana.accept();
    everyoneHas(room, "one\nnew\ntwo");
  });

  it("adds at the very end of the note, after what others typed there", () => {
    for (const added of ["\n", "\nmore", "\nmore\n"]) {
      const [room, ana, ben] = open(NOTE);
      ana.propose(NOTE + added);
      assert.deepEqual(ana.states, ["ready"]);
      ben.typeAfter("End", " (Ben)");
      room.sync();
      ana.accept();
      everyoneHas(room, `${NOTE} (Ben)${added}`);
    }
  });

  it("applies the parts that still fit and leaves the rest", () => {
    const [room, ana, ben] = open(NOTE);
    ana.propose(NOTE.replace("x = 1", "x = 3").replace("cat", "dog"));
    ben.change("cat", "bird");
    room.sync();
    assert.deepEqual(ana.states, ["ready", "changed"]);
    const shown = ana.pending.after;
    assert.partialDeepStrictEqual(ana.accept(), { status: "applied", applied: 1, leftOut: 1 });
    everyoneHas(room, shown);
    assert.equal(shown, NOTE.replace("x = 1", "x = 3").replace("cat", "bird"));
  });

  it("applies nothing when the change moved just before the click", () => {
    const [room, ana, ben] = open(NOTE);
    ana.propose(NOTE.replace("cat", "dog"));
    ben.change("here.", "there.");
    room.sync();
    const typed = ben.text;
    assert.equal(ana.accept({ readFor: 50 }).status, "look-again");
    everyoneHas(room, typed);
    assert.equal(ana.accept().status, "applied");
    everyoneHas(room, typed.replace("cat", "dog"));
  });

  it("typing far away does not hold Accept back", () => {
    const [room, ana, ben] = open(NOTE);
    ana.propose(NOTE.replace("cat", "dog"));
    ben.typeAt(0, "a");
    room.sync();
    assert.equal(ana.accept({ readFor: 0 }).status, "applied");
    everyoneHas(room, `a${NOTE.replace("cat", "dog")}`);
  });

  it("Reject changes nothing, and nothing can be accepted after it", () => {
    const [room, ana] = open(NOTE);
    ana.propose(NOTE.replace("cat", "dog"));
    ana.review.commitRejected("m0");
    assert.equal(ana.accept(), null);
    everyoneHas(room, NOTE);
  });

  it("one change can be left out and taken back in", () => {
    const [room, ana] = open(NOTE);
    ana.propose(NOTE.replace("x = 1", "x = 3").replace("cat", "dog"));
    ana.review.setSkipped("c0", true);
    assert.deepEqual(ana.states, ["skipped", "ready"]);
    ana.review.setSkipped("c0", false);
    ana.review.setSkipped("c1", true);
    ana.accept({ readFor: 0 });
    everyoneHas(room, NOTE.replace("x = 1", "x = 3"));
  });
});

describe("more than one edit", () => {
  it("a second click on Accept does nothing", () => {
    const [room, ana] = open(NOTE);
    ana.propose(NOTE.replace("x = 1", "x = 2"));
    ana.accept();
    assert.equal(ana.accept(), null);
    everyoneHas(room, NOTE.replace("x = 1", "x = 2"));
  });

  it("two people accepting the same change get it once", () => {
    for (const to of ["x = 2", "x = 1 + 1", "", "x = 1\nz = 9"]) {
      const [room, ana, ben] = open(NOTE);
      ana.propose(NOTE.replace("x = 1", to));
      ben.propose(NOTE.replace("x = 1", to));
      ana.accept();
      room.sync();
      assert.deepEqual(ben.states, ["done"], JSON.stringify(to));
      assert.equal(ben.accept().status, "nothing-left");
      everyoneHas(room, NOTE.replace("x = 1", to));
    }
  });

  it("the second of two overlapping changes is not applied on top", () => {
    const [room, ana, ben] = open(NOTE);
    ana.propose(NOTE.replace("The cat sat", "A dog sat"));
    ben.propose(NOTE.replace("The cat sat", "The bird stood"));
    ana.accept();
    room.sync();
    assert.deepEqual(ben.states, ["changed"]);
    ben.accept();
    everyoneHas(room, NOTE.replace("The cat sat", "A dog sat"));
  });

  it("two edits to different parts both go in", () => {
    const [room, ana, ben] = open(NOTE);
    ana.propose(NOTE.replace("x = 1", "x = 3"));
    ben.propose(NOTE.replace("cat", "dog"));
    ana.accept();
    ben.accept(); // Before Ana's edit has arrived.
    everyoneHas(room, NOTE.replace("x = 1", "x = 3").replace("cat", "dog"));
  });

  it("applied without a review, a repeated edit still goes in once", () => {
    const [room, ana, ben] = open(NOTE);
    const after = NOTE.replace("x = 1", "x = 2");
    const now = (person, id) =>
      person.review.applyNow(
        person.note,
        { messageId: id, before: "", after, source: "chat", createdAt: 0 },
        edits.get(person),
      );
    const edits = new Map([ana, ben].map((p) => [p, new LiveAiEdit(p.note.trackNote(), after)]));
    assert.equal(now(ana, "a").status, "applied");
    room.sync();
    assert.equal(now(ben, "b").status, "nothing-left");
    everyoneHas(room, after);
  });
});

describe("undo", () => {
  it("takes back only the AI's edit, not what was typed just before", () => {
    const [room, ana] = open(NOTE);
    ana.typeAfter("End", " of mine");
    ana.propose(ana.text.replace("cat", "dog"));
    ana.accept();
    ana.typeAt(0, "after ");
    ana.undo();
    assert.equal(ana.text, `${NOTE.replace("cat", "dog")} of mine`);
    ana.undo();
    everyoneHas(room, `${NOTE} of mine`);
  });

  it("keeps what others typed since, and redo brings the edit back", () => {
    const [room, ana, ben] = open(NOTE);
    ana.propose(NOTE.replace("cat", "dog").replace("x = 1", "x = 3"));
    ana.accept();
    room.sync();
    ben.typeAfter("End", " by Ben");
    ben.typeAfter("dog sat", " down");
    room.sync();
    ana.undo();
    everyoneHas(room, `${NOTE.replace("cat sat", "cat sat down")} by Ben`);
    ana.redo();
    everyoneHas(room, `${NOTE.replace("cat sat", "dog sat down").replace("x = 1", "x = 3")} by Ben`);
  });

  it("someone else's undo does not take back your AI edit", () => {
    const [room, ana, ben] = open(NOTE);
    ben.typeAfter("End", " by Ben");
    room.sync();
    ana.propose(ana.text.replace("cat", "dog"));
    ana.accept();
    room.sync();
    ben.undo();
    everyoneHas(room, NOTE.replace("cat", "dog"));
  });

  it("the Undo button keeps later typing, and leaves text that was changed since", () => {
    const [room, ana, ben] = open(NOTE);
    ana.propose(NOTE.replace("cat", "dog").replace("x = 1", "x = 2"));
    ana.accept();
    ana.typeAt(0, "mine\n");
    room.sync();
    ben.change("x = 2", "x = 25");
    room.sync();
    assert.equal(ana.review.takeBack(ana.note), "partly");
    everyoneHas(room, `mine\n${NOTE.replace("x = 1", "x = 25")}`);
    assert.equal(ana.review.takeBack(ana.note), null, "only once");
  });

  it("the Undo button works with redo when nothing else happened", () => {
    const [room, ana] = open(NOTE);
    ana.propose(NOTE.replace("cat", "dog"));
    ana.accept();
    assert.equal(ana.review.takeBack(ana.note), "undone");
    everyoneHas(room, NOTE);
    ana.redo();
    everyoneHas(room, NOTE.replace("cat", "dog"));
  });
});

describe("offline", () => {
  it("typing inside the replaced text at the same moment is not lost", () => {
    const [room, ana, ben] = open(NOTE);
    ben.online = false;
    ana.propose(NOTE.replace("The cat sat here.", "Nothing to see."));
    ben.typeAfter("The cat", " (Ben's)");
    ana.accept();
    ben.online = true;
    room.sync();
    assert.equal(ana.text, ben.text);
    assert.match(ana.text, / \(Ben's\)/);
  });

  it("a review that was open while offline is checked against what arrives", () => {
    const [room, ana, ben] = open(NOTE);
    ana.online = false;
    ana.propose(NOTE.replace("cat", "dog"));
    ben.change("cat", "bird");
    room.sync();
    assert.deepEqual(ana.states, ["ready"]);
    ana.online = true;
    room.sync();
    assert.deepEqual(ana.states, ["changed"]);
  });
});

describe("everyone's place in the note", () => {
  it("carets stay where they were, also in a long note rewritten by the model", () => {
    const lines = Array.from({ length: 6_000 }, (_, i) => `Line ${i} says something`);
    const [room, ana, ben] = open(lines.join("\n"));
    const near = ben.caretBefore("Line 3000 says");
    const same = ben.caretBefore("says something\nLine 11 ");
    const after = lines.with(10, "Line 10 says something new").with(5_990, "Changed").join("\n");
    ana.propose(after);
    const touched = [];
    ben.note.ytext.observe((event) => touched.push(...event.delta));
    ana.accept();
    everyoneHas(room, after);
    assert.match(near(), /^Line 3000 says/);
    assert.match(same(), /^says something new\nLine 11 /);
    const size = touched.reduce((n, d) => n + (d.insert?.length ?? 0) + (d.delete ?? 0), 0);
    assert.ok(size < 60, `${size} letters were touched`);
  });

  it("an edit that changes nothing sends nothing", () => {
    const [, ana] = open(NOTE);
    ana.propose(NOTE);
    let sent = 0;
    ana.note.ydoc.on("update", () => { sent += 1; });
    ana.accept();
    applyResolvedEdit(ana.note, { ops: [] });
    assert.equal(sent, 0);
  });
});
