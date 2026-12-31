# Put VimTex online

The site runs on Vercel. The rooms run on a Cloudflare Worker. Do the Worker first: the site needs its address to build.
You need a Vercel account, a Cloudflare account, this repo and Node 22 or newer.
Button names marked (?) are from memory and may have moved.

## 1. Rooms (Cloudflare)

```bash
npm ci
npx wrangler login
npm run deploy:collab:production
```

A new account may be asked to pick a `workers.dev` name (?). At the end wrangler prints an address like
`https://vimtex-collab.you.workers.dev`. **Copy it. This is your Worker address.**

## 2. The room secret

Make one, save it in your password manager, then paste it when the second command asks:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
npx wrangler secret put ROOM_SECRET -c workers/collab/wrangler.jsonc --env production
```

Don't change it later: every view link already shared would stop working.

## 3. Site (Vercel)

1. Vercel > **Add New** > **Project** > import this repo (?). Leave the build settings alone.
2. Before pressing Deploy, open **Environment Variables** and add one:

   | Name | Value |
   |---|---|
   | `ROOM_SERVICE_ORIGIN` | your Worker address |

3. Press **Deploy**. If the variable is missing or wrong, the build stops and says so.
4. Open the project's **Domains** and copy the short address, like `https://your-app.vercel.app`. **This is your site address.**
   Don't use the long address of a single deployment: it asks visitors to log in.

## 4. Tell the rooms about the site

```bash
npx wrangler secret put ALLOWED_ORIGINS -c workers/collab/wrangler.jsonc --env production
```

Paste the site address. For several, separate them with commas; each time you run this it replaces the whole list.

## 5. Check

```bash
npm run launch:check -- https://your-app.vercel.app https://vimtex-collab.you.workers.dev
```

It acts like visitors: opens the pages, makes a room, joins it as two people, and tries to edit through a view link.
Fix the first line marked `FAIL`, using the fix it prints, and run it again until it says `Ready`.
It never prints secrets. Its test room expires after an hour.

## Later

- **Own domain:** add it in Vercel, redeploy, add it to `ALLOWED_ORIGINS` (step 4), then run the check with it.
- **Any change to a Vercel variable** needs a redeploy. A Cloudflare secret works at once.
- **Worker updates by themselves (optional):** add `CF_API_TOKEN` and `CF_ACCOUNT_ID` as GitHub Actions secrets. From then on,
  a push to `main` that changes the Worker, or `lib/`, goes live once every test has passed. Without them that job skips.
  Vercel does not wait for the tests.
- **Shared AI key (optional):** without it, people can still use their own key. Settings are listed in
  [`docs/DEPLOYMENT_ARCHITECTURE.md`](docs/DEPLOYMENT_ARCHITECTURE.md#shared-ai-key).

## Get a lost note back

Cloudflare keeps 30 days of every room's changes, also after the room has expired. This copies a room as it was at a
moment you choose. The live room is not touched. The room id is the part after `room=` in its address.

```bash
npx cf auth login
npx cf durable-objects export --worker vimtex-collab --class RoomObject --name ROOM_ID --timestamp 2026-12-31T14:30:00Z --output room.sqlite
npm run room:read -- room.sqlite
```

The time ends in `Z`, so it is UTC. For an expired room, choose a time before it expired. The first minute or two of a
new room can't be chosen. The last command writes the note and each saved version as `.tex` files; paste the one you
want into a room. Chat, comments and drawings stay in `room.sqlite` but are not written out.

Tried on 31 December 2026: a live test room was overwritten, and its earlier text came back.

These files hold someone's note, and the room's password does not protect them. Ask whoever owns it first, and delete
them afterwards.

## When something breaks

- **The site or the rooms are down:** GitHub emails you when **Live check** fails. It runs every six hours.
- **One thing fails:** Cloudflare > Workers > `vimtex-collab` > **Logs** (?) keeps seven days. Look for level `error`: it
  names what failed and where in the code, never the text of a note.

## Undo

| To undo | Do this |
|---|---|
| A bad site version | Vercel > Deployments > the previous one > **Instant Rollback** (?). Free accounts can go back one version. New pushes then stay offline until you promote one. |
| A bad Worker version | `npx wrangler rollback -c workers/collab/wrangler.jsonc --env production`. Cloudflare refuses to go back past a version that added a kind of storage, such as the first one with teams (`migrations` tag `v2`). Then fix it and deploy again. Never deploy code from before teams over rooms that are in a team: it doesn't know their rules, so old links would open them again. |
| Close it to everyone, keep the rooms | Set `ALLOWED_ORIGINS` to `https://closed.example`. People see "Can't reach this room yet". |
| Remove everything | Delete the Vercel project, then `npx wrangler delete -c workers/collab/wrangler.jsonc --env production`. **Treat this as deleting every room.** |

## What the free plans allow

From search excerpts of the official pages on 24 December 2026; the pages could not be opened, so look before you rely on a number.

| | Limit | When it is reached |
|---|---|---|
| Cloudflare requests ([limits](https://developers.cloudflare.com/workers/platform/limits/)) | 100,000 a day | Rooms stop until 00:00 UTC. The site stays up. |
| Cloudflare room time ([pricing](https://developers.cloudflare.com/durable-objects/platform/pricing/)) | 13,000 GB-s a day | Same |
| Cloudflare writes (same page) | 100,000 rows a day | Same |
| Cloudflare storage (same page) | 5 GB in total | Saving fails |
| Vercel traffic ([Hobby plan](https://vercel.com/docs/plans/hobby)) | 100 GB, 1,000,000 requests a month | **The whole site is paused**, possibly for 30 days |

Set by this app: 32 editors and 32 readers in one room, about 60 new rooms a minute, and a room lasts 30 days unless someone renews it.
Vercel's free plan is meant for personal projects; the exact rule on commercial use was not checked.

**If rooms stop working**, people keep what they typed. The page says it can't reach the room, keeps the text in their
browser, and puts it back when the room answers. Nobody can start a new room until then.
