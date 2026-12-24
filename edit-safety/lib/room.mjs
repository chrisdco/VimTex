// Two or three people in one note, on one machine, with a network that only
// delivers when the test says so. Everything they use is the app's own code;
// only the socket and the model are stand-ins.
import * as Y from "yjs";
import { AiReviewStore } from "../../lib/ai-review-store.ts";
import { LiveAiEdit } from "../../lib/ai-live-edit.ts";
import { WorkspaceController } from "../../lib/workspace-controller.ts";
import { askAboutNote } from "../../lib/ai-ask.ts";
import { streamAiChat } from "../../lib/ai-client.ts";
import { holdModel } from "./model.mjs";

const USER = (name) => ({ name, color: "#fff", colorLight: "#fff3" });

export class Person {
  constructor(name, clientId) {
    this.name = name;
    this.note = new WorkspaceController({
      roomId: "test-room",
      user: USER(name),
      collaborationEnabled: false,
    });
    // A fixed id, so the same test always merges the same way.
    this.note.ydoc.clientID = clientId;
    this.note.provider.awareness.clientID = clientId;
    this.note.provider.awareness.setLocalState({ user: USER(name) });
    this.review = new AiReviewStore();
    this.online = true;
    this.inbox = [];
  }
  get text() {
    return this.note.getText();
  }
  get pending() {
    return this.review.getPending();
  }
  /** State of each change under review, such as ["ready", "changed"]. */
  get states() {
    return (this.pending?.changes ?? []).map((c) => c.state);
  }

  // Typing goes in the way the editor puts it in: a tracked transaction.
  edit(change) {
    this.note.ydoc.transact(() => change(this.note.ytext), null);
  }
  /** Replace the only place that says `find`. */
  change(find, put) {
    const at = this.text.indexOf(find);
    if (at === -1 || this.text.indexOf(find, at + 1) !== -1) {
      throw new Error(`"${find}" is not there exactly once in ${JSON.stringify(this.text)}`);
    }
    this.edit((t) => {
      t.delete(at, find.length);
      if (put) t.insert(at, put);
    });
  }
  typeAfter(find, put) {
    const at = this.text.indexOf(find) + find.length;
    this.edit((t) => t.insert(at, put));
  }
  typeAt(at, put) {
    this.edit((t) => t.insert(at, put));
  }
  undo() {
    this.note.undoManager.undo();
  }
  redo() {
    this.note.undoManager.redo();
  }

  /** Put a caret just before `find`; returns what it stands before later on. */
  caretBefore(find) {
    const mark = Y.createRelativePositionFromTypeIndex(this.note.ytext, this.text.indexOf(find));
    return () =>
      this.text.slice(
        Y.createAbsolutePositionFromRelativePosition(mark, this.note.ydoc).index,
      );
  }

  /** Ask for an edit. The answer comes when the test feeds the model. */
  ask({ mode = "edit" } = {}) {
    const abort = new AbortController();
    const model = holdModel();
    const done = askAboutNote({
      note: this.note,
      signal: abort.signal,
      mode,
      send: (document) =>
        streamAiChat(
          { instruction: "please", document, model: "test/model", signal: abort.signal },
          {},
        ),
    }).then(
      ({ turn, live }) => {
        if (live) {
          this.review.setPending(
            {
              messageId: `m${model.id}`,
              before: "",
              after: turn.proposedAfter,
              source: "chat",
              createdAt: 0,
            },
            live,
          );
        }
        return turn;
      },
      (error) => ({ failed: error.name, message: error.message }),
    );
    return { ...model, done, stop: () => abort.abort() };
  }

  /** Review an edit at once, without a model in between. */
  propose(after, messageId = "m0") {
    this.review.setPending(
      { messageId, before: this.text, after, source: "chat", createdAt: 0 },
      new LiveAiEdit(this.note.trackNote(), after),
    );
  }

  /** Accept after having had time to read, unless told otherwise. */
  accept({ readFor = 10_000 } = {}) {
    return this.review.accept(this.note, Date.now() + readFor);
  }
}

export class Room {
  constructor(text, names = ["Ana", "Ben"]) {
    this.people = names.map((name, i) => new Person(name, i + 1));
    const [first] = this.people;
    for (const person of this.people) {
      person.note.ydoc.on("update", (update, origin) => {
        if (origin === "network") return;
        for (const other of this.people) {
          if (other !== person) other.inbox.push(update);
        }
      });
    }
    if (text) first.note.ydoc.transact(() => first.note.ytext.insert(0, text), "seed");
    this.sync();
    for (const person of this.people) person.note.undoManager.clear();
  }

  /** Deliver everything to everyone who is online. */
  sync() {
    for (const person of this.people) if (person.online) this.deliver(person);
  }
  deliver(person, count = Infinity) {
    for (const update of person.inbox.splice(0, count)) {
      Y.applyUpdate(person.note.ydoc, update, "network");
    }
  }

  close() {
    for (const person of this.people) {
      person.review.reset();
      person.note.destroy();
    }
  }
}
