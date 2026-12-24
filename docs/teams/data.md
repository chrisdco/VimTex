# Limits, export, deletion and health

What a team holds, how to get it out, how to remove it, and how to see that the server is well.
The page is "Usage and data"; deleting the team is at the end of "Settings".

| Part | Where |
|---|---|
| Plans as a table, `limit(plan, key)` | `lib/team/plans.ts` |
| Counting and refusing | `lib/team/server/limits.ts` |
| Usage page, room sizes, counts per day | `features/usage.ts`, `server/daily.ts` |
| Search inside notes | `features/search.ts` |
| Export | `features/export.ts`, `lib/team/export.ts`, `lib/team/zip.ts` |
| Trash, deleting a team, unused rooms | `features/trash.ts`, `deletion.ts`, `retention.ts` |
| Request log | `server/log.ts` |

## Limits

- Every team is on `free`. `team` and `self-hosted` only show that another plan is another row.
  There are no payments, and `CURRENT_PLAN` is the one place that would change.
- A limit refuses new things. Opening, editing and exporting always work.
- People, rooms and invites are counted from their rows on every check. Storage is a stored number:
  each room is asked for its size, once a day while it is in use, 40 rooms at a time.
  `POST usage/measure` asks them all again.

## Search inside notes

- The team keeps a plain copy of each note, up to 500,000 characters. It is read ten minutes after the
  room was last opened, once a day while the room is in use, and removed when the room goes to the
  trash or leaves the team.
- 1,000 notes of 8 KB take 9 MB and a search takes about 16 ms; notes of 40 KB take 42 MB and 60 ms
  (measured with SQLite on Node). An index of letter groups answers sooner, but takes four times the space.
- Access is checked on every search. Owners and admins find only what was shared with them, because
  opening any other room is written in the log.
- API tokens can't use it. The copy does not count as storage.

## Export

The browser asks for ten rooms at a time and writes the zip itself. The server keeps no second copy
of all notes, there is no half-finished job to clean up, and a request makes 20 calls to rooms at
most, for 10 rooms or 1000. The cost: the page must stay open, and the zip is not compressed.

- Rooms that can't be read are named in `README.txt`, and the export goes on.
- Versions are listed (time, label, who), but their text is not included.
- Settings are copied by name from `DEFAULT_TEAM_SETTINGS`, so a secret kept elsewhere can't slip in.
- A feature adds its own JSON file with `exportData(ctx)`.

## Trash and deletion

1. **Trash.** The room's row moves from `rooms` to `trash`, so it disappears from every list and gets
   no new pass. Then the room is told to end links, earlier passes and connections.
2. **30 days later**, or with "Delete now", the room empties its storage. Its id stays used up.
3. **A team** waits 7 days, everyone sees it, and any owner can undo. Then everyone is signed out, all
   rooms are erased, and the team's database goes last, because it is the list of what is left to do.

Each step is written down before the room is asked, and crossed out after it said yes. A stop
halfway, or a room that doesn't answer, is repeated with growing pauses. The Node server picks up
unfinished work at start (`instrumentation.ts`); on Cloudflare alarms survive by themselves.

A feature that keeps data per room should remove it on the `room.deleted` event. Data kept inside
the room's own object goes without extra code on Cloudflare; on Node, add it to `erase` in `node.ts`.

Backups are outside this: Cloudflare can restore a Durable Object to a point in the last 30 days.

## Unused rooms

Off by default. A room is used when a member opens it or its text changes; reading counts, because
losing a note people still read is worse than keeping one. Choosing a time only shows what it would
do. No room moves without a line in the log 14 days before, also right after the rule is turned on,
and rooms can be marked "Always keep".

Separate from this, a server with `DEFAULT_TTL_MS` (the public one: 30 days) removes a team room that
no member opened for that long. The page says so when it applies.

## Is it working?

- `GET /healthz` answers 200 or 503. Node checks that its data folder can be written and SQLite opens;
  the Worker asks a real Durable Object, at most every 10 seconds.
- Every team request writes one line:
  `{"event":"vimtex.team.request","method":"POST","route":"rooms/:id/pass","status":200,"ms":3,"requestId":"9f2c51ab03"}`.
  No team, person, room or text.
- Errors carry the same `requestId`, and server errors show it on the page as "Reference". Search the
  log for it to find the `vimtex.team.error` line with the stack.
- Counts per day (people active, rooms opened, exports) are three numbers in the team's own database,
  kept 90 days, with no person attached and sent nowhere.

`node --experimental-strip-types scripts/smoke-cf-data.mjs` proves trash, restore, erasing and team
deletion on the real Worker, locally.
