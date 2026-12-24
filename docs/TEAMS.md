# Teams

A team is an optional layer around rooms: people with roles, rooms they can open, and the
tools an organisation asks for. The editor does not depend on it. A room without a team works
as before, by link.

## How it fits together

```
browser ── /team pages ──► /api/teams/<id>/… ──► one team = one SQLite database
   │                                              (Durable Object, or a file on Node)
   │        5-minute signed pass                        │ attach, links, drop member
   └──────────────► room (WebSocket, /api/rooms) ◄──────┘
```

| Part | Where |
|---|---|
| Who may do what (`can`, `canAssign`, `roomAccessFor`) | `lib/team/policy.ts`, one pure file for server and browser |
| Paths, limits, JSON shapes | `lib/team/contract.ts` |
| Signed pass | `lib/team/pass.ts`, with a copy for Node in `scripts/y-ws/room-auth.js`; a test keeps them equal |
| Request handling, sessions, log | `lib/team/server/service.ts` |
| Features | `lib/team/server/features/`, one module each |
| Hosts | `workers/collab/src/team-object.ts` and `lib/team/server/node.ts` |
| Pages | `app/team`, `components/team` |
| Signing in | [teams/signin.md](teams/signin.md) |
| Limits, export, deletion, health | [teams/data.md](teams/data.md) |

## Decisions

- **People belong to a team, not to VimTex.** There is no global account. The session cookie is
  HttpOnly and scoped to the team's path, so one team never sees another's.
- **The room does not ask the team.** Opening a room needs a pass: room, person, view or edit,
  five minutes, signed. If the team is slow, open rooms keep working.
- **Taking access away has three parts:** the team stops signing passes, the room refuses passes
  dated before the change, and the person's open sockets close. The order to the room is written
  down in the same transaction and repeated until the room has heard it.
- **One clock.** Pass dates and "refuse before" dates both come from the team.
- **Hidden means not found.** A room you may not open answers 404, not 403.
- **Secrets are stored as hashes** and shown once.
- **The log is written by `ctx.record`,** after the change worked, and never contains a secret.

## Features in detail

- [People, rooms, activity, settings](teams/people.md)
- [Team rooms in the editor](teams/editor.md): passes, moving a room, losing access
- [Library](teams/library.md): shared macros and room templates
- [Comments](teams/comments.md): in every room, with or without a team

## Running it

- Teams need no setting. On the split deploy the Worker must go out first or together with the pages:
  it holds the team databases (migration `v2`).
- `ROOM_CREATE=team` stops new rooms outside a team (see [SETTINGS.md](SETTINGS.md)).
- `TEAM_CREATE=off` stops new teams, on the Worker and on Node. Existing teams keep working. The
  Worker also makes at most about ten teams a minute, and so does Node (`TEAM_CREATE_PER_MINUTE`).

## Add a feature

1. Write `lib/team/server/features/<name>.ts` exporting a `TeamFeature`: its tables, routes, and
   if needed `onEvent`, `job` or `authenticate`.
2. Add it to `features/index.ts`. Every route names the action it needs in `can`.
3. Never edit a schema step that has shipped. Add a new list.
4. Put its page in `components/team/sections/` and its line in `sections.tsx`.
5. A route is closed to API tokens unless it says `tokens: true`. To let webhooks tell about a new
   log entry, add it to `WEBHOOK_EVENTS` in `lib/team/connect.ts`.

## Guides

- [API and MCP](teams/api.md), [receiving webhooks](teams/webhooks.md), [saving notes to GitHub](teams/save-to-github.md)
- [How connections are built, and why](teams/connect.md)
