# Team library

Shared macros and room templates. Guests read them; members, admins and owners change them.

## Macros

A macro is a name, a number of arguments, a definition and a note. Every room opened with
`team=<id>` in its address can use the list: preview, equations in the editor, equation
images, completion and exports.

| Part | Where |
|---|---|
| Reading, checking, writing out definitions | `lib/macros.ts`, pure, used by server and browser |
| The macros this page may use | `lib/shared-macros.ts`, the one place everything reads them |
| Tables and routes | `lib/team/server/features/library.ts` |
| Fetching them into a room | `components/team/TeamLibraryHost.tsx` |

**Which definition wins:** one inside the equation, then one kept in the note, then the team's.

**Versions.** Each change adds rows and never edits one, so the list as it was at any version can
be read back. Going back is itself a new version. Versions stay for a year; the page lists 50.

**Two people at once.** A save names the version the person was looking at. If the macro has
changed since, the save is refused and says who changed it.

**What is refused, on the server too:** names that are not letters or are part of LaTeX itself,
unbalanced braces, `#2` in a macro with one argument, definitions that define macros, macros that
use themselves or each other in a circle, macros that grow past 2,000 characters written out, and
deleting a macro that another one uses.

**What is only warned about, in the form:** hiding a LaTeX command, changing the number of
arguments, breaking another macro, and definitions the preview can't draw. The server has no
KaTeX, so it does not check these.

**Limits on cost.** Shared macros draw on the same budget per equation as macros written in the
note (`lib/math-limits.ts`). Equations that produce a lot from them also count against the
page's shared time.

**Open rooms** ask for the list when they are looked at again, and once a minute while visible.

### People without the team

Someone with a plain link has no session, so they don't get the team's macros: they see the
command name in red. The Share panel and the command palette then offer "Write \norm into the
note". This puts the definitions the note uses at its end, as comments:

```
% Macros used in this note (from the team library)
% \newcommand{\norm}[1]{\left\lVert #1\right\rVert}
% End of macros
```

The editor, view-only links and embeds read this block. It also fixes the meaning: when the team
changes a macro later, a note with its own copy keeps the old form until someone chooses
"Update \norm in the note". Notes without a block follow the team.

### Exports

- `.tex`: the macros the note uses, and those they need, go in the preamble.
- Markdown: macros are written out in full, because other apps don't know them.
- PDF and equation images are drawn, so they need nothing. "TeX" on an equation copies what was
  typed.

## Templates

A title, a note and the text. `{{course}}` asks for a value, as in personal templates. A room
started from a template is a copy, joins the team with the team's default access, and does not
change when the template does. Templates appear in the new-sheet picker only in a team room.

## Limits

300 macros of 500 characters; 100 templates of 30,000 characters. Not supported: arguments with
default values, delimited `\def` arguments, LaTeX packages. The server can't see which rooms use
a macro. "Check steps" does not know shared macros and says it can't check those lines.

## Handouts

One copy of a template for each student, on its own page. `lib/team/server/features/handouts.ts`.

- Whoever may add rooms can hand out. The page shows them their own handouts; owners and admins see all.
- A copy is a team room with links off, named for one student and the person who handed it out.
  Owners and admins can open it, as they can any room. `{{name}}` in the template becomes the student's name.
- Who gets a copy is written down first; then the rooms are made 20 at a time by the job. A room that
  fails is tried again a minute later. Handing out more than the team has place for is refused as a whole.
- At the deadline a student's access becomes "view" and they are disconnected, so an open page turns
  to view only. A person's own deadline goes before everyone's. Moving it gives the right to edit back.
- Adding people makes only the copies that are missing. A copy in the trash is not made again until it
  is deleted for good.
