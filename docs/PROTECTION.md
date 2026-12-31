# Who can do what, and what stops abuse

For the hosted site: Vercel for the pages, one Cloudflare Worker for rooms, both
on free plans. The local Node server is for one person or a trusted group and
has fewer limits. Change this page together with the code it describes.

## What each key can do

| | View link | Edit link | The browser that made the room | Team member |
| --- | --- | --- | --- | --- |
| Read the note | yes | yes | yes | by their role |
| Earlier versions | no | yes | yes | yes |
| Write, comment, restore | no | yes | yes | if they may edit |
| Password and expiry | no | no | yes | the team decides |
| Move the room into a team | no | no | yes | |

- The maker's key (`owner`) is made with the room and kept in that browser. It
  is never in a link. "Move to another browser" on the rooms page takes it along.
- Lost it? The note can still be read, edited and copied into a new room.
- Rooms made before this have no maker on record. Their edit links keep what
  they could do, or those rooms would have settings nobody can change.
- Edit links can still delete the whole text. Earlier versions bring it back.

## Limits

| What | Each visitor | Everyone | Where |
| --- | --- | --- | --- |
| Making a room | 20 a minute | 60 a minute | Worker |
| Trying a password | 20 a minute for a room | | Worker |
| Opening live connections | 120 a minute | 64 in a room | Worker |
| Messages in a room | 300 in 2 seconds | | Room |
| AI with the shared key | 10 a minute | the provider's own limits | Site |

- A visitor is an address as Cloudflare sees it; the addresses of one home count
  as one. Browsers make and unlock rooms at the Worker directly, because through
  the site everyone would arrive from Vercel's addresses.
- Wrong passwords block the one guessing, not the room. New passwords have at
  least 8 characters, so guessing at this pace gets nowhere.
- Cloudflare counts these per location and roughly. They stop a script, not a
  large attack from many addresses.

## What the page may load

`lib/content-policy.ts` lists it: no code from other sites, and no sending to
other servers. Inline scripts stay allowed, because the pages are static files
and Next.js needs a page made per visit to do without. The first defence is
still that text from notes is never put in a page as HTML without cleaning.

## What is left

- **The free plan's 100,000 requests a day.** The Worker has to run to refuse a
  request, and that counts. A script calling its address all day can use them
  up; rooms then stop until midnight UTC, notes stay safe, and people keep
  typing in their browser. Two ways to close it:
  1. The Worker on a domain of ours at Cloudflare, `workers_dev` off, with the
     one free rate limiting rule. Cloudflare then refuses before the Worker runs.
  2. The paid plan, 5 dollars a month, with a spending limit.
- **Storage.** 5 GB for all rooms. Unused rooms go after 30 days. Many addresses
  making rooms for days could still fill it.
- **Many addresses at once.** Nothing on a free plan stops that fully.
