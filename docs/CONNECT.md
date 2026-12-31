# Connect VimTex with other things

Two ways in and out exist today: put a live note on another page, and open text
from another tool as a new note. Neither needs an account or an API key.

## Embed a note

In Studio Enhanced: **Share room → Embed on a page…**, pick a theme and height,
then copy the code. It looks like this:

```html
<iframe src="https://YOUR-VIMTEX/embed?room=ROOM_ID&amp;theme=light#view=VIEW_TOKEN"
  title="VimTex note" width="100%" height="400" style="border:0"
  loading="lazy" referrerpolicy="no-referrer"></iframe>
```

- **Web page, blog, course page that accepts HTML:** paste the code.
- **Apps that ask for a link** (Notion's embed block, for example): use
  **Copy link only**.
- Pages that remove iframes, such as a GitHub README, cannot show it.

| Part | Meaning |
|------|---------|
| `room` | Room id |
| `theme` | `light`, `dark`, or leave out to follow the reader's system |
| `#view=` | View token. Must be after the `#` |

Good to know:

- Anyone who can see the page can read the note, and can find its view link in
  the page source. They cannot edit.
- Readers are not shown as people in the room. On the Cloudflare service a room
  has 32 places for readers (embeds and view links together) and 32 separate
  places for people who can edit, so readers can never lock an editor out. This
  suits a class or a small page, not a busy public one.
- When the reader places are taken, the embed says "This room is full of
  readers" and tries again by itself, less often each time. The Node server has
  no limit on either.
- An embed lets go of the room after a minute in a hidden tab and rejoins when
  the tab is shown.
- A view link shows the note as it is now, not its earlier versions.
- A room with a password shows "This note has a password". Embeds never ask for
  passwords.
- When the room expires, the embed says so.
- A view link cannot be switched off by itself. Setting a room password stops
  new readers; letting the room expire stops everyone.

### Rules the embed keeps

- The view token is read from the fragment only. In the query it is ignored.
- An edit key is never used. If the address holds one, it is removed and, with no
  view token, the page says the link is incomplete.
- `/embed` is the only page that may be framed. Everything else is sent with
  `frame-ancestors 'none'` and `X-Frame-Options: DENY` (`next.config.ts`).
- The embed saves nothing in the browser.

## Open text as a new note

```
https://YOUR-VIMTEX/new#tex=ENCODED_TEXT&title=ENCODED_TITLE
```

The page shows the text and asks. Only after **Create note** is a room made and
filled. Encode both values with `encodeURIComponent` (or `URLSearchParams`):

```js
const link =
  "https://YOUR-VIMTEX/new#tex=" + encodeURIComponent(text) +
  "&title=" + encodeURIComponent(title);
```

A bookmarklet that opens the selected text:

```js
javascript:(()=>{const e=encodeURIComponent,t=String(getSelection());if(t)open("https://YOUR-VIMTEX/new#tex="+e(t)+"&title="+e(document.title),"_blank","noopener")})()
```

- The text stays in the fragment, so it is not sent to the server by opening the
  link. It is sent when the person creates the note.
- Up to 100 KB of text. Some apps shorten long links well before that; for long
  notes, file import is safer.
- The title becomes a `# heading`, unless the text already starts with one or has
  `\title{}`. It is cut at 120 characters.
- The text is treated like an imported file: only the body of a full LaTeX
  document is kept, and `$` maths is changed to `\( \)` and `\[ \]`.
- The text is untrusted. HTML in it is shown as text, control characters are
  removed, and a link that cannot be decoded is refused.

## Later connections (designed, not built)

Nothing in this table exists. The order follows
[PRODUCT_STRATEGY.md](./PRODUCT_STRATEGY.md): the live session comes first, and
enterprise features wait until customers ask for them.

| Connection | What it would do | Value | Effort | Risk | What must exist first |
|------------|------------------|-------|--------|------|-----------------------|
| **Overleaf handoff** | "Open in Overleaf" from Export, sending a complete `.tex` file | High: this is the stated path, "derive in VimTex; publish in Overleaf" | S | Low. The text goes to another company, so say so before sending | An export that compiles as a full document, and a check of Overleaf's current open-by-link rules |
| **Obsidian and VS Code** | First, a command that opens the selection through `/new`. Later, sync a file with a room | Medium: these users already like keyboards and plain text | S for the command, L for sync | Low for the command. High for sync: two copies can disagree | Nothing for the command. Sync needs a rule for conflicts and safe storage for edit keys |
| **MCP server** | Lets an AI assistant read a room, and suggest changes to it | Medium: fits the AI plan, but few people would set it up today | M | High if it can write. Room text is untrusted and could steer the assistant | Read-only access with a view token first. Writes only as suggestions a person accepts |
| **Webhooks** | Tell another service when a room changes | Low: no known use yet | M | Medium. The server would call addresses strangers choose | A real request, room owners, signed messages, retries, and blocking of private addresses |
| **Zotero** | Pick a reference and insert its citation | Low to medium: helps researchers, who are a secondary audience. BibTeX paste already covers part of it | M | Low to medium. Needs each person's Zotero key | Proof that people cite in rooms, and a way to keep keys in the browser only |
| **LMS / LTI** | Open or embed a room from a course, with the right people in it | High for teachers, if classes adopt VimTex | L | High. Student data, school rules and long support | Teachers already using embeds, accounts, classroom roles, more than 32 readers per room, a privacy review |
| **SSO** | Sign in with a company or school account | None until an organisation wants to buy | L | High. Mistakes lock people out or let the wrong ones in | Accounts, teams, and a customer asking for it |

Suggested order: Overleaf handoff, then the Obsidian and VS Code command, then a
read-only MCP server. The rest should wait for someone who needs it.
