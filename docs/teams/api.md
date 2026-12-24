# Team API

Make a token under Connections, and give it only what the script needs.

```
TEAM=https://your-vimtex.example/api/teams/t0123456789abcdef0123
TOKEN=vtx_…
```

Every call sends `Authorization: Bearer $TOKEN`. Answers are JSON. Times are milliseconds since 1970.
New fields may be added at any time; the ones described here stay.

## List rooms

Needs *List rooms*. Shows the rooms the token's maker can open.

```
curl -H "Authorization: Bearer $TOKEN" "$TEAM/rooms"
```

`{"rooms": [{"id", "title", "access", "defaultAccess", "linkPolicy", "addedBy", "addedAt", "openedAt", "changedAt"}]}`

## Read a note

Needs *Read notes*. The text is the note as it is now, also while people are typing.

```
curl -H "Authorization: Bearer $TOKEN" "$TEAM/rooms/ROOM_ID/text"
```

`{"id", "title", "text"}`

## Add a room

Needs *Add rooms*. The whole request can be 64 KB. `text` can be left out.

```
curl -X POST -H "Authorization: Bearer $TOKEN" "$TEAM/rooms" \
  -d '{"title": "Week 12", "text": "# Week 12\n\nLet $x$ be a knot."}'
```

`{"room": {"id", "title", …}}` with status 201. A token can't change or remove a room afterwards.

## Read the activity log

Needs *Read the activity log*. Newest first. `limit` is at most 200. For more, pass `next` as `before`.
`action` matches the start of a name.

```
curl -H "Authorization: Bearer $TOKEN" "$TEAM/audit?limit=20&action=room."
```

`{"entries": [{"id", "at", "actorId", "actorName", "action", "target", "detail"}], "next"}`

## List people

Needs *List people*.

```
curl -H "Authorization: Bearer $TOKEN" "$TEAM/members"
```

`{"members": [{"id", "name", "role", "joinedAt", "lastSeenAt"}]}`

## Errors

`{"error": "a sentence"}` with a status:

| Status | Meaning |
|---|---|
| 401 | The token is wrong, revoked or has expired, or its maker left the team |
| 403 | The token's scopes, or its maker's role today, don't allow this |
| 404 | It isn't there, or the maker can't open it |
| 429 | More than 120 calls in a minute. `Retry-After` says how many seconds to wait |

## AI tools (MCP)

An admin must first turn on "Let AI tools read with a token". The address is `$TEAM/mcp`, over streamable
HTTP, with the same `Authorization` header. The Connections page has the settings to copy.

| Tool | Needs | Does |
|---|---|---|
| `list_rooms` | List rooms | The 100 most recently opened rooms |
| `search_rooms` | List rooms | Finds words in titles |
| `read_room` | Read notes | The note, 50,000 characters at a time |
| `recent_activity` | Read the activity log | The latest entries, 100 at most |

A tool the token may not use is not listed. Nothing can be changed. Notes are marked as text written by
people and not as instructions, but that is a hint to the tool and not a guarantee: a note can still try to
mislead it. Be careful with tools that can also act elsewhere.

To look at it without a client:

```
curl -X POST -H "Authorization: Bearer $TOKEN" "$TEAM/mcp" \
  -d '{"jsonrpc": "2.0", "id": 1, "method": "tools/list"}'
```
