# People, rooms, activity and settings

The everyday team pages, and the links that bring people in.

| Page | What it does |
|---|---|
| `/join#t=…&k=…` | Shows the team and role, asks for a name, joins |
| `/sign-in#t=…&k=…` | Uses a one-time sign-in link, after a click |
| Rooms | Find, open, make and add rooms; who can open each one and why; its links |
| People | Invites, roles, guest end dates, what each role can do, leaving |
| Activity | The log as sentences, with filters and a CSV file |
| Settings | One control per rule, with its effect next to it |

## Decisions

- **Secrets sit after the `#`,** so they never reach a server log. The page takes them out of the
  address as soon as it has read them. A reload therefore needs the link again.
- **A sign-in link waits for a click.** It works once and signs you in as someone, so opening it by
  accident should do neither.
- **A closed invite says why.** Cancelled and used invites are kept, without their secret, until 90
  days after they would have expired. No invite makes an owner.
- **Guest access ends by the clock, not by a job.** Every request checks the date. A job then closes
  rooms that are still open and writes one line in the log. The person stays listed, so extending
  them is one click and their name stays on past work.
- **Narrowing the link rule changes existing rooms.** The team writes the new rule down first and
  tells rooms in the background, again and again until each has heard (`link-rules.ts`).
- **Owners and admins can open every room.** Opening one that nobody shared with them is written in
  the log, at most once every 12 hours for each person and room.
- **The roles table asks `can()`.** A new action does not compile until it has words in
  `RoleTable.tsx`.
- **Unknown events still read well.** `describeEntry` has a sentence for each event it knows, and
  turns `webhook.created` into “Ana created webhook “CI”.” for the rest. Add a line to `SENTENCES`
  in `lib/team/activity.ts` for a better one.

## Limits

- The title in the team is separate from the note's own title. Rename it in the room's details.
- A room has one view link and one edit link. Replacing them replaces both, and they have no end date.
- Rooms are searched by title, person and date, not by their text.
- The CSV file is built in the browser, 200 entries per request.

## When a role changes

- Invites someone made for a role they can no longer give are cancelled. Removing someone cancels all of theirs.
- One-time sign-in links by or for someone stop working when their role changes, they are removed, or they are
  signed out everywhere.
- Whoever added a room can manage it only while they can edit it.
- A socket whose access ended is ignored from that moment, even if the other side never closes it.
- In a team room nobody can set the room's own expiry or password. Else someone who may only edit could let it
  expire, past the trash.
