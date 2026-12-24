# Settings

Every environment variable the servers read. All are optional unless the table says otherwise.
`lib/settings-doc.test.mjs` fails when the code and this page differ.

- **Node** means one server that does everything: `npm start`. Put settings in `.env`, or in the
  service that starts it, and restart.
- **Site** means the web app on Vercel. Redeploy after a change.
- **Worker** means the room server on Cloudflare: `npx wrangler secret put NAME`, or `vars` in
  `workers/collab/wrangler.jsonc`.

[LAUNCH.md](../LAUNCH.md) has the steps for a public site.

## Who may make things

| Setting | Where | Default | Effect |
|---|---|---|---|
| `ROOM_CREATE` | Node, Worker | anyone | `team`: new rooms can only be made inside a team. Rooms that exist keep working. |
| `TEAM_CREATE` | Node, Worker | anyone | `off`: nobody can start a new team. Teams that exist keep working. |
| `TEAM_CREATE_PER_MINUTE` | Node | `10` | How many teams can be made in a minute. The Worker's own limit is in `wrangler.jsonc`. |

**Only for your own group:** make your team first, then set `ROOM_CREATE=team` and `TEAM_CREATE=off`.
With `ROOM_CREATE=team` alone, a stranger could still start a team and make rooms in it.
A person who manages a team room can still take it out of the team, which leaves an ordinary room.
On a Node server, old rooms that were opened but never shared may have no record and then stop
opening: add the ones you need to a team first.

## Address and data

| Setting | Where | Default | Effect |
|---|---|---|---|
| `HOST` | Node | `0.0.0.0` | Network address to listen on. |
| `PORT` | Node | `3001` | Port to listen on. |
| `NODE_ENV` | Node | set by `npm` | `production` for `npm start`, `development` for `npm run dev`. |
| `YPERSISTENCE` | Node | none | Folder for the text of notes. **Without it, notes live in memory and a restart loses them.** |
| `ROOM_DATA_DIR` | Node | `rooms` beside `YPERSISTENCE`, else `.data/rooms` | Folder for passwords, links and expiry. Versions are inside it, `teams` is beside it. |
| `YROOM_IDLE_MS` | Node | `1800000` | How long an empty room stays in memory, in ms. `0` lets it go at once. |
| `GC` | Node | on | `false` keeps deleted text inside the live document. Files grow; not needed for history. |
| `VIMTEX_MAX_SNAPSHOTS` | Node | `50` | Versions kept for each room. Pinned ones are not counted. |
| `VIMTEX_MAX_SNAPSHOTS_HARD` | Node | `100` | Versions kept for each room, pinned ones included. |
| `VIMTEX_TTL_NEVER` | Node | allowed | `0`: rooms must have an end date when someone sets one. |
| `TTL_NEVER_ALLOWED` | Worker | allowed | `false`: rooms must have an end date, 30 days away at most. |
| `DEFAULT_TTL_MS` | Worker | `0` | Life of a new room in ms. `0` means no end. |
| `NEXT_PUBLIC_HIDE_TTL_NEVER` | Node, Site | shown | `1` hides "No expiry" in room settings. |

`npm start` always uses `0.0.0.0` and `3001`. For another address start the server yourself:
`NODE_ENV=production HOST=127.0.0.1 PORT=8080 node server.mjs`.

**Backup:** stop the server, copy the folders of `YPERSISTENCE`, `ROOM_DATA_DIR` and `teams`, and keep
`ROOM_SECRET` with them. To restore, put them back and start with the same settings.

## Secrets

| Setting | Where | Default | Effect |
|---|---|---|---|
| `ROOM_SECRET` | Node, Worker | **required on the Worker; set it on every server other people can reach** | Signs view links, password unlocks and team passes. Changing it ends those, and team webhooks and sign-in settings must be entered again. |
| `ALLOWED_ORIGINS` | Worker | **required** | Addresses of the site, separated by commas. Others can't connect. |

## Site and Worker together

| Setting | Where | Default | Effect |
|---|---|---|---|
| `ROOM_SERVICE_ORIGIN` | Site | **required on Vercel**; else this server keeps the rooms | Address of the Worker. Read when the site is built. |
| `NEXT_PUBLIC_COLLAB_WS_URL` | Site | from `ROOM_SERVICE_ORIGIN` | Address of the live connection, only to override it. |
| `NEXT_PUBLIC_APP_URL` | Node, Site | Vercel's own address | Address used in link previews. |
| `VERCEL`, `VERCEL_ENV`, `VERCEL_URL`, `VERCEL_PROJECT_PRODUCTION_URL` | Site | set by Vercel | Tell the site where it runs. Don't set them. |
| `WORKER_VERSION` | Worker | `dev` | Name shown by `/healthz`. |

## AI

People can always use their own key. These are for a key you pay for.

| Setting | Where | Default | Effect |
|---|---|---|---|
| `OPENROUTER_API_KEY` | Node, Site | none | Turns on the free OpenRouter models for everyone. |
| `OPENCODE_API_KEY` | Node, Site | none | Turns on the free OpenCode models for everyone. |
| `AI_ADMISSION_SECRET` | Site, Worker | none | Same value on both. Without it Vercel refuses to use the shared key. |
| `AI_ADMISSION_ORIGIN` | Site | `ROOM_SERVICE_ORIGIN` | Address of the Worker that checks visitors. |
| `AI_ADMISSION_BYPASS` | Node, Site | off | `1` skips that check, so anyone can use the shared key. |
| `NEXT_PUBLIC_TURNSTILE_SITE_KEY` | Site | none | Public Turnstile key for the check. |
| `TURNSTILE_SECRET_KEY` | Worker | none | Its secret half. |

## Teams

| Setting | Where | Default | Effect |
|---|---|---|---|
| `TEAM_SSO_HOSTS` | Node, Worker | none | Sign-in services on a private or plain http address that teams may use, separated by commas. |
| `TEAM_WEBHOOKS_ALLOW_LOCAL` | Node, Worker | off | `1` lets webhooks reach this machine. For development only, never on a public server. |

## Development and extras

| Setting | Where | Default | Effect |
|---|---|---|---|
| `ALLOWED_DEV_ORIGINS` | Node | this machine | More host names that `npm run dev` accepts, separated by commas. |
| `AUTO_TUNNEL`, `VIMTEX_AUTO_TUNNEL` | Node | off | `1` opens a public Cloudflare quick tunnel at start. Needs `cloudflared`. |
| `AUTO_TUNNEL_URL` | Node | this server | Address the tunnel leads to. |
| `CLOUDFLARED_PATH` | Node | `cloudflared` | Where that program is. |
| `CALLBACK_URL` | Node | none | Sends the contents of a room to this address after changes. |
| `CALLBACK_OBJECTS` | Node | `{}` | What to send, as JSON: `{"codemirror": "Text"}`. |
| `CALLBACK_TIMEOUT` | Node | `5000` | Longest wait for that address, in ms. |
| `CALLBACK_DEBOUNCE_WAIT`, `CALLBACK_DEBOUNCE_MAXWAIT` | Node | `2000`, `10000` | Quiet time before sending, and the longest delay, in ms. |
