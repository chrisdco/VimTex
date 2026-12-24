# Team rooms in the editor

A room that belongs to a team opens at `/?room=ID&team=TEAMID`. A room without
a team works as it always has.

## What it does

- **Opening.** The editor asks the team for a pass and joins with it. The pass
  says whether this member may edit or only read. Room passwords are for links,
  so members are never asked for one.
- **Staying in.** A pass lasts five minutes. Requests ask for a new one shortly
  before the old one ends, and every join after the first uses a new one.
- **Changes while the room is open.** When a member's access changes, the room
  closes the connection (code 4001). The editor asks again. If the member may
  now only read, or may now edit, the room is joined afresh without a page
  load. If they were removed, a bar says so and the editor stops trying.
- **Moving a room in.** Share, then "Move to a team…". It is there only when
  this browser knows a team. The form first says what happens to links and
  embeds.
- **Sharing a team room.** The Share panel says who can open the room, shows
  the rule for links, and lets someone who manages the room change the rule and
  make new links.
- **History.** A version saved by a member carries the name from their pass.
  Other names were typed by someone and are marked "typed name".

## Decisions

- `lib/team/room-pass.ts` is the one place that knows when a pass runs out.
  The connection and the room requests both ask it.
- A pass is never in the page address or in storage. The connection does send
  it as a query value, because browsers can't add headers to a WebSocket. A log
  of socket addresses would hold it for the five minutes it lasts.
- An edit or view link in the address wins over a remembered team. The team is
  remembered for a room only after it has let this browser in once.
- Text the tab knows it has not sent is not thrown away by a role change. The
  tab keeps it until the person chooses to reload.
- Text that could not be sent is copied to this browser. If access was taken
  away or the link stopped, the copy is deleted. If the person is only signed
  out, it stays and is sent after they sign in. It also stays when a link stopped
  but this browser knows the room's team, and is sent when they open the room as
  a member. It is never sent while they may
  only read.
- After a move the page loads again, so the browser can warn about unsent text.
- A room can be added to its team only once. Otherwise an old edit link could
  be used to add it again and gain access.

## Limits

- New links are shown once. To copy them later, make new ones, which stops the
  old ones.
- Removing someone from the team also ends their session, so their browser
  first sees "signed out", not "removed". A copy of unsent text stays there
  until they sign in again and are refused.
- A saved version names who saved it, not everyone who edited since the last.
- Saving again without changing the text returns the version already there,
  with its first author.
- The "move to another browser" file does not carry which team a room is in.
