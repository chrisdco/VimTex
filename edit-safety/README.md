# Checks that AI edits are safe in a shared note

You ask @vimothy to fix a line. While it answers, a friend rewrites that line, or deletes it, or moves it. Then you
press Accept. What happens to your friend's typing?

This folder tests that. No model is asked, so it is free, needs no key and gives the same result every time.

## Why this is separate from `evals/`

| | `evals/` | `edit-safety/` |
| --- | --- | --- |
| The question | Is the answer any good? | Is the note safe, whatever the answer is? |
| What is tested | The model and our prompt | Our own code around the model |
| When a better model comes out | Scores change, and old cases become too easy | Nothing changes |
| Use it when | You change the prompt or pick a model | You change chat, review, undo or syncing |

A better model gives better answers. It does not know what your friend typed while it was thinking, and it cannot stop
a double click, a lost connection or a bad undo. That part is ours, so these checks stay useful.

A good model score with a failure here means: good suggestions that can damage the note. Fix this one first.

## What must always be true

1. Nothing a person typed is lost.
2. Accept gives exactly what the review showed. If the note changed, the review changes with it and says so.
3. The same change never goes in twice.
4. Undo takes back the AI's edit and nothing else.
5. Everyone ends up with the same note, and their carets stay where they were.
6. An answer that was cut off changes nothing.

## Run it

```sh
npm run test:edits                             # also part of npm test
EDIT_SAFETY_RUNS=5000 npm run test:edits       # more random rooms (400 by default)
EDIT_SAFETY_SEED=123 npm run test:edits        # one random room again, after a failure
```

- `test/people.test.mjs`: one test for each moment, such as "does not bring back text that someone removed".
- `test/random.test.mjs`: three people type, move lines, go offline, ask, accept and undo in a random order. A failure
  prints its seed.
- `lib/room.mjs`: the people. They use the app's own note, review and undo code. Only the network is a stand-in, so a
  test decides who has seen what.
- `lib/model.mjs`: the model. It says what the test tells it to, when the test tells it to, and can stop half way.
- `e2e/ai-shared-note.spec.ts`: the main moments again in a real browser with two people.

## How the app does it

`lib/ai-live-edit.ts` follows the note from the moment you ask. Each part of the edit is matched to where its text is
now:

| What happened to the text | What the review does |
| --- | --- |
| Nothing, or it was moved | Offers the change in the right place |
| Another part of the same line was edited | Offers the change and says the result keeps both |
| The same words were changed | Leaves it out, and shows the line as it is now |
| It was removed | Leaves it out. It does not come back |
| Someone already made this change | Nothing to do |

If nothing is left to accept, you can ask again about the note as it is now.

## What it does not cover

- **Two people pressing Accept in the same split second.** Neither has the other's edit yet, so both go in. Nothing
  typed is lost and everyone sees the same note, but the same words can then be there twice.
- **Undo with Ctrl+Z after someone edited the AI's own words** keeps their letters, which can leave a mixed word. The
  Undo button in the message checks for this and leaves such text alone.
- **Meaning.** If you rename a letter in five places and one was changed meanwhile, the other four are offered. The
  review says so, but you decide whether that makes sense.
- **The server.** Its own checks on who may edit are tested in `workers/collab/test`.
