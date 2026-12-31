# VimTex

Write maths together, live. Type LaTeX, see it rendered beside you, and share a link so others can edit the same note. Vim keys if you want them, and an AI that edits the note with you.

![The editor: LaTeX on the left with another person's cursor in it, the rendered maths on the right](docs/media/editor.webp)

<sub>Not the Vim plugin [`lervag/vimtex`](https://github.com/lervag/vimtex). This one runs in the browser.</sub>

## What it does

- **One note, many people.** Everyone's cursor is visible, and typing at the same time merges.
- **LaTeX as you type.** Rendered beside the source or in the line itself. Export to `.tex`, Markdown or PDF.
- **Ask `@vimothy`.** It suggests a change to the note, and you review it before it goes in.
- **No account.** Share an edit link or a view-only link, with a PIN if you like.
- **History.** Go back to an earlier version of the note.
- **Teams, if you need them.** Roles, invites, passkeys and an activity log.

## The interesting parts

**Each room is its own small server.** On Cloudflare, one Durable Object per room holds the note, who is in it, who may edit, and when it expires. There is no shared database to coordinate through. [How it is deployed](docs/DEPLOYMENT_ARCHITECTURE.md)

**The AI must not undo your friend's work.** An answer takes seconds, and the note keeps changing meanwhile. Each suggested change is matched to where its text is now. If someone rewrote those words, that part is left out. [How that is tested](edit-safety/README.md): simulated people type, go offline, accept and undo in random order, and nothing a person typed may be lost.

**Going offline is normal.** If the room can't be reached, your typing is kept in the browser and merged back later.

```
Browser ── pages, AI ───────► Next.js on Vercel
   └────── live edits ──────► Cloudflare Worker ──► one Durable Object per room (SQLite)
```

Built with Next.js, TypeScript, CodeMirror 6, Yjs and KaTeX.

## Run it

```bash
npm install
npm run dev
```

Open [localhost:3001](http://localhost:3001) and press **Share**. The AI needs a key; everything else works without one.

[Full guide](docs/GUIDE.md) · [Put it online](LAUNCH.md) · [Settings](docs/SETTINGS.md) · [Contributing](docs/CONTRIBUTING.md)

## Credits and licence

VimTex started from [Bosco Chanam's VimTex](https://github.com/boscochanam/VimTex) and has since gone its own way.

There is no licence yet. You are welcome to read the code; please ask before reusing it.
