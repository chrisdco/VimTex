# Comments

Threads tied to a piece of the note, in any room, with or without a team. Select text and choose
Comment, press `gc` in Vim, or Ctrl/Cmd+Alt+M. With nothing selected it takes the equation or line at
the caret. `]c` and `[c` (Ctrl/Cmd+Alt+N and P) move between open comments.

## Decisions

- **Comments live in the room's document** (`Y.Map` "comments"), beside the text and the chat. They
  sync, work offline and are saved on both hosts with no server code. The cost: the server cannot
  check who wrote one.
- **One small entry per message**, not one object per thread. Two replies at the same moment are both kept.
- **Tied by character ids.** A comment names its first and last character by Yjs id, so edits
  around and inside it need no bookkeeping.
- **It also keeps the words** and 32 characters on each side. Undo, paste and restore put in *new*
  characters, so ids alone would lose the comment for everybody.

| What happens | What the comment does |
|---|---|
| Text around or inside it changes | Moves or grows with it. Text typed right at an edge stays outside |
| Part of its text is deleted | Keeps to what is left |
| All of its text is deleted | The thread stays, last in the list, and says so |
| The text comes back (undo, paste, moved line) | Ties to it again, for everyone |
| Text is undone | Comments are not part of undo, either way |
| A version is restored | Today's comments stay, and tie to the restored text where it fits |
| A version is forked into a new room | Comments and chat stay behind: the new room can have other readers |

Finding words again is careful: a comment on `x` does not jump to another `x`. It needs matching
surroundings, or to be the only such passage (20 characters, or a whole line). If two places fit
equally well, it stays loose.

Whoever brings the text back writes the new tie. After a restore, which nobody's browser did, each
editor's browser waits a random one to five seconds and the first one does it.

## Names

Names are typed. Any editor can write any name into the document, so the panel says names are not
checked and never shows a comment as coming from a verified team member. "(you)", Edit and Delete go by
a random id kept in this browser for this room. That is a convenience, not a lock: someone with an
edit link and the skill can change any comment, as they can any text. Showing verified authors needs
the server to sign or store comments.

## View-only people

They can read everything and write nothing. The room server refuses all their changes, and that rule is
unchanged. The panel says so. Letting them comment needs a server route that adds a comment on their behalf.

## Safety and limits

- Everything read from the document is checked and rebuilt; odd entries are skipped. Text is shown
  as text. Maths goes through the same KaTeX path as the note, with trusted commands off.
- 200 threads, 50 messages each, 2,000 characters per message and per selection, 400,000 characters
  in all, against 6 MB for a saved room. Reaching a limit says what to do.
- Anyone who can edit may delete a *resolved* thread, so a full room can be cleared.
- `@name` stands out for people in the room. Nobody is notified.
- The preview marks commented equations; commented prose is marked in the editor only.
- A room without comments shows no comments button and loads none of the panel's code.

## Where

`lib/comments/anchor.ts` (ties), `entries.ts` (what is stored, checks, limits), `store.ts` (state and
changes), `lib/cm-comments.ts` (marks in the editor), `components/comments/` (panel, preview marks).
`readThreads(doc.getMap("comments"))` has no browser code, so an export on the server can use it.
