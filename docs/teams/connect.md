# How other systems talk to a team

Three ways in or out, all on the Connections page, all managed by owners and admins:

| | Direction | Code |
|---|---|---|
| API tokens | a script asks the team | `features/tokens.ts` |
| Webhooks | the team tells a service | `features/webhooks.ts` |
| MCP | an AI tool reads | `features/mcp.ts` |

They share one idea: a token is a smaller version of a person, not a new kind of user.

## Decisions

**A route is closed to tokens unless it says otherwise.** Several routes ask people only for
"may list rooms" and then look at the room itself, for example to remove it. A scope alone would have
opened those. So each route a token may use says `tokens: true`, and a new route starts closed.

**Checks happen at the moment of use.** The scopes, the maker's role and whether the maker is still in
the team are read on every request. There is no copy to go stale. A cookie sent beside a token is ignored.

**Only the scopes on the list.** No scope covers people, invites, tokens or settings, so a leaked token
can't make itself permanent.

**The log names the token,** as `Ada (token: Nightly backup)`. A token's reads of a note are logged once
an hour for each room, so the log stays readable.

**Webhooks go through an outbox.** The message is written down next to the log entry and a job sends it.
The request that caused it never waits, and a restart loses nothing. A message is claimed before it is
sent, so two jobs can't send it twice. A receiver can still get one twice if the server stops between
sending and noting it, which is why every message has a fixed id.

**Seven tries over a little more than a day, then a pause.** The webhook pauses after a day without one
success, not after a count of failures: a busy team can fail ten times in a second of downtime.

**Signing secrets are not stored.** They are worked out from the server's secret, the webhook and a
version number. The address is stored encrypted, because a Slack address is itself a password. If
`ROOM_SECRET` changes, make new webhooks.

**Each event lists the fields that may leave.** If a log entry later gains a field, it stays home until
someone adds it to the list.

**MCP is written by hand,** in one file. It answers each message with one JSON reply and keeps no session.
A library would have been larger than the four tools. It is off until an admin turns it on.

## Addresses inside the network

A webhook makes the server call an address someone typed, so it could be used to reach a private machine.

| Check | Node | Worker |
|---|---|---|
| https only, no IP addresses, no `localhost`, `.local`, `.internal` and similar | yes | yes |
| Checked again on every send | yes | yes |
| Redirects are not followed, the answer's text is never read or shown | yes | yes |
| The name is looked up, refused if any address is private, and that same address is used | yes | **no** |

A Worker can't see which address a name leads to. A name that points to a private address is not
refused there. It runs on Cloudflare's network and not inside yours, so it should find nothing to reach,
but that is Cloudflare's promise and not a check in this code.

For development, `TEAM_WEBHOOKS_ALLOW_LOCAL=1` allows `http://127.0.0.1` and `http://localhost`. It is off
by default. Never set it on a public server.

## Limits

- 5 webhooks, 50 tokens. 120 calls a minute for each token, 10 tests or repeats a minute for each team.
  The counters are in memory and guard against loops; they are not a quota.
- A token reads every room its maker can open. It can't be limited to some rooms.
- There is no "note changed" event, and events of other features must be added to the list first.
- What happens while a webhook is paused is not sent later.
- MCP has no tool for comments and does not search inside notes. It speaks the versions with an
  `initialize` step (2025-03-26 to 2025-11-25). Newer clients fall back to these.
- On a Node server without `YPERSISTENCE`, note text lives in memory, and reading it after a restart
  answers 404.

## Try it

`scripts/smoke-connect.mjs` runs tokens, note text and webhooks against a server with a real receiver:

```
TEAM_WEBHOOKS_ALLOW_LOCAL=1 npm run dev
node scripts/smoke-connect.mjs http://127.0.0.1:3001
```

`npm run smoke:cf` runs the same steps on the Worker.
