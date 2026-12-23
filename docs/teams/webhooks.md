# Receiving webhooks

Add one under Connections. Each message is a POST with a JSON body:

```json
{
  "type": "room.added",
  "timestamp": "2026-12-23T20:11:04.000Z",
  "team": { "id": "t0123456789abcdef0123", "name": "Topology group" },
  "actor": { "id": "m0123456789abcdef0123", "name": "Maren Holt" },
  "target": "r0123456789abcdef0123",
  "data": { "title": "Knots" },
  "text": "Maren Holt added the room “Knots”."
}
```

| `type` | `target` | `data` |
|---|---|---|
| `room.added`, `room.removed` | room id | `title` |
| `room.renamed` | room id | `from`, `to` |
| `member.joined` | person id | `name`, `role` |
| `member.role_changed` | person id | `name`, `from`, `to` |
| `member.left`, `member.removed` | person id | `name` |
| `webhook.test` | webhook id | nothing |

Messages never hold the text of a note. New fields may be added, so ignore those you don't know.

## Answer

Answer with any 2xx status within 10 seconds, and do slow work afterwards. Anything else, a redirect
included, is a failure. Failed messages go again after 30 seconds, 5 minutes, 30 minutes, 2, 8 and
16 hours. After a day without one success the webhook pauses, and the activity log says so.

The same message can come twice. `webhook-id` stays the same, so remember the ids you have handled.
Messages can also come out of order.

## Check the signature

The headers follow [Standard Webhooks](https://www.standardwebhooks.com), which has libraries for many
languages: `webhook-id`, `webhook-timestamp` (seconds) and `webhook-signature`. Without a library, in Node:

```js
import { createHmac, timingSafeEqual } from "node:crypto";

// `body` is the raw text of the request, before JSON.parse.
function verify(secret, headers, body) {
  const time = headers["webhook-timestamp"];
  if (Math.abs(Date.now() / 1000 - Number(time)) > 5 * 60) return false;
  const key = Buffer.from(secret.replace("whsec_", ""), "base64");
  const signed = `${headers["webhook-id"]}.${time}.${body}`;
  const expected = createHmac("sha256", key).update(signed).digest();
  return headers["webhook-signature"].split(" ").some((part) => {
    const given = Buffer.from(part.replace("v1,", ""), "base64");
    return given.length === expected.length && timingSafeEqual(given, expected);
  });
}
```

"New secret" makes a new one. For one day messages carry both signatures, so you can change the
receiver without losing any.

## Slack

Make an [incoming webhook](https://api.slack.com/messaging/webhooks) in Slack, paste its address and
choose the Slack format. Each message is then `{"text": "Maren Holt added the room “Knots”."}`.
Slack does not check signatures. Its address works like a password, so VimTex does not show it again.
