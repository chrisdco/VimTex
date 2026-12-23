import { createHmac } from "node:crypto";
import { WEBHOOK_EVENTS, type Delivery, type Webhook, type WebhookFormat } from "../../connect.ts";
import type { AuditEntry } from "../../contract.ts";
import { newId, TeamError, text, type Route } from "../http.ts";
import { limitCalls } from "../rate.ts";
import { PRIVATE_ADDRESS, publicUrl } from "../outbound.ts";
import { seal, unseal } from "../seal.ts";
import type { TeamContext, TeamFeature } from "../types.ts";

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const MAX_WEBHOOKS = 5;
/** Waits after each failed try: seven tries over a little more than a day. */
const WAITS = [MINUTE / 2, 5 * MINUTE, 30 * MINUTE, 2 * HOUR, 8 * HOUR, 16 * HOUR];
/** Few at once: a Durable Object may only make so many calls each time it runs. */
const AT_ONCE = 10;
const KEEP_MS = 14 * DAY;
const KEEP_EACH = 100;

type HookRow = {
  id: string;
  name: string;
  host: string;
  /** Encrypted: the address of a Slack webhook, for one, is itself a password. */
  sealed_url: string;
  format: WebhookFormat;
  events: string;
  created_at: number;
  paused: Webhook["paused"];
  failing_since: number | null;
  secret_version: number;
  secret_changed_at: number;
};
type DeliveryRow = {
  id: string;
  webhook_id: string;
  event: string;
  body: string;
  status: Delivery["status"];
  tries: number;
  created_at: number;
  tried_at: number | null;
  next_at: number;
  problem: string | null;
};

const SCHEMA = [
  [
    `CREATE TABLE webhooks (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, host TEXT NOT NULL, sealed_url TEXT NOT NULL,
      format TEXT NOT NULL, events TEXT NOT NULL, created_at INTEGER NOT NULL,
      paused TEXT NOT NULL DEFAULT 'no', failing_since INTEGER,
      secret_version INTEGER NOT NULL DEFAULT 1, secret_changed_at INTEGER NOT NULL)`,
    `CREATE TABLE webhook_deliveries (
      id TEXT PRIMARY KEY, webhook_id TEXT NOT NULL, event TEXT NOT NULL, body TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'waiting', tries INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL, tried_at INTEGER, next_at INTEGER NOT NULL, problem TEXT)`,
    `CREATE INDEX webhook_deliveries_due ON webhook_deliveries(status, next_at)`,
    `CREATE INDEX webhook_deliveries_list ON webhook_deliveries(webhook_id, created_at)`,
  ],
];

const toWebhook = (row: HookRow): Webhook => ({
  id: row.id,
  name: row.name,
  host: row.host,
  format: row.format,
  events: JSON.parse(row.events) as string[],
  createdAt: row.created_at,
  paused: row.paused,
  failingSince: row.failing_since,
});

const toDelivery = (row: DeliveryRow): Delivery => ({
  id: row.id,
  event: row.event,
  status: row.status,
  tries: row.tries,
  createdAt: row.created_at,
  triedAt: row.tried_at,
  nextAt: row.status === "waiting" ? row.next_at : null,
  problem: row.problem,
});

/**
 * Worked out from the server's secret, so there is no copy of it to steal from
 * the database. A new version is a new secret.
 */
function signingSecret(ctx: TeamContext, hook: Pick<HookRow, "id">, version: number): string {
  return createHmac("sha256", ctx.secret)
    .update(`team webhook ${ctx.teamId} ${hook.id} ${version}`)
    .digest("base64");
}

/** The Standard Webhooks headers, so receivers can use a ready-made library. */
function signedHeaders(ctx: TeamContext, hook: HookRow, id: string, body: string) {
  const time = Math.floor(ctx.now() / 1000);
  // For a day after a change the old secret signs too, so nothing is lost meanwhile.
  const versions =
    hook.secret_version > 1 && ctx.now() - hook.secret_changed_at < DAY
      ? [hook.secret_version, hook.secret_version - 1]
      : [hook.secret_version];
  const signatures = versions.map((version) => {
    const key = Buffer.from(signingSecret(ctx, hook, version), "base64");
    return `v1,${createHmac("sha256", key).update(`${id}.${time}.${body}`).digest("base64")}`;
  });
  return {
    "content-type": "application/json",
    "user-agent": "VimTex-Webhooks/1",
    "webhook-id": id,
    "webhook-timestamp": String(time),
    "webhook-signature": signatures.join(" "),
  };
}

/** Slack reads <!channel> and links in angle brackets; a room title must not become one. */
const slackText = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** Only the fields the event lists go out, whatever else its log entry holds. */
function messageFor(ctx: TeamContext, format: WebhookFormat, entry: AuditEntry): string {
  const team = ctx.sql.all<{ id: string; name: string }>(`SELECT id, name FROM team`)[0]!;
  const event = WEBHOOK_EVENTS[entry.action];
  const sentence = event
    ? event.say(entry.actorName, entry.detail)
    : `This is a test from the team ${team.name} in VimTex.`;
  if (format === "slack") return JSON.stringify({ text: slackText(sentence) });
  return JSON.stringify({
    type: entry.action,
    timestamp: new Date(entry.at).toISOString(),
    team: { id: team.id, name: team.name },
    actor: { id: entry.actorId, name: entry.actorName },
    target: entry.target,
    data: Object.fromEntries((event?.fields ?? []).map((f) => [f, entry.detail[f] ?? null])),
    text: sentence,
  });
}

function queue(ctx: TeamContext, hook: HookRow, entry: AuditEntry): string {
  const id = newId("d");
  ctx.sql.run(
    `INSERT INTO webhook_deliveries (id, webhook_id, event, body, created_at, next_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
    id,
    hook.id,
    entry.action,
    messageFor(ctx, hook.format, entry),
    ctx.now(),
    ctx.now(),
  );
  return id;
}

const findDelivery = (ctx: TeamContext, id: string) =>
  ctx.sql.all<DeliveryRow>(`SELECT * FROM webhook_deliveries WHERE id = ?`, id)[0];

/** Sends once. Says what went wrong, or null. Never repeats what the other side answered. */
async function post(ctx: TeamContext, hook: HookRow, row: DeliveryRow): Promise<string | null> {
  try {
    // Checked again each time: the rules may have become stricter since it was saved.
    const url = publicUrl(unseal(ctx, hook.sealed_url), ctx.outbound.local);
    const status = await ctx.outbound.post(
      url.href,
      signedHeaders(ctx, hook, row.id, row.body),
      row.body,
    );
    if (status >= 200 && status < 300) return null;
    if (status >= 300 && status < 400) return `Answered ${status}. Redirects are not followed.`;
    return `Answered ${status}.`;
  } catch (err) {
    if (err instanceof TeamError) return err.message;
    const { name, code } = err as { name?: string; code?: string };
    if (code === PRIVATE_ADDRESS) return "The name leads into a private network.";
    return name === "TimeoutError" || name === "AbortError" ? "No answer within 10 seconds." : "Could not connect.";
  }
}

/** One try. The row is claimed first, so two runs at once can't send it twice. */
async function attempt(ctx: TeamContext, hook: HookRow, id: string, again: boolean): Promise<void> {
  ctx.sql.run(
    `UPDATE webhook_deliveries SET tries = tries + 1, tried_at = ?, next_at = ? WHERE id = ?`,
    ctx.now(),
    ctx.now() + MINUTE,
    id,
  );
  const row = findDelivery(ctx, id)!;
  const problem = await post(ctx, hook, row);
  const wait = again ? WAITS[row.tries - 1] : undefined;
  const status = problem === null ? "sent" : wait === undefined ? "failed" : "waiting";
  ctx.sql.run(
    `UPDATE webhook_deliveries SET status = ?, problem = ?, next_at = ? WHERE id = ?`,
    status,
    problem,
    ctx.now() + (wait ?? 0),
    id,
  );
  if (problem === null) {
    ctx.sql.run(`UPDATE webhooks SET failing_since = NULL WHERE id = ?`, hook.id);
    return;
  }
  if (!again) return;
  ctx.sql.run(
    `UPDATE webhooks SET failing_since = COALESCE(failing_since, ?) WHERE id = ?`,
    ctx.now(),
    hook.id,
  );
  const paused = ctx.sql.all(
    `UPDATE webhooks SET paused = 'failing'
     WHERE id = ? AND paused = 'no' AND failing_since <= ? RETURNING id`,
    hook.id,
    ctx.now() - DAY,
  );
  if (paused.length > 0) {
    ctx.record(null, { action: "webhook.paused", target: hook.id, detail: { name: hook.name, problem } });
  }
}

/** The outbox: sends what is due and says when to look again. */
async function sendDue(ctx: TeamContext): Promise<number | null> {
  ctx.sql.run(`DELETE FROM webhook_deliveries WHERE created_at < ?`, ctx.now() - KEEP_MS);
  const due = ctx.sql.all<{ id: string; webhook_id: string }>(
    `SELECT d.id, d.webhook_id FROM webhook_deliveries d JOIN webhooks w ON w.id = d.webhook_id
     WHERE d.status = 'waiting' AND d.next_at <= ? AND w.paused = 'no'
     ORDER BY d.next_at, d.created_at LIMIT ?`,
    ctx.now(),
    AT_ONCE,
  );
  await Promise.all(due.map((d) => attempt(ctx, findHook(ctx, d.webhook_id), d.id, true)));
  return (
    ctx.sql.all<{ at: number | null }>(
      `SELECT MIN(d.next_at) AS at FROM webhook_deliveries d JOIN webhooks w ON w.id = d.webhook_id
       WHERE d.status = 'waiting' AND w.paused = 'no'`,
    )[0]?.at ?? null
  );
}

function findHook(ctx: TeamContext, id: string): HookRow {
  const row = ctx.sql.all<HookRow>(`SELECT * FROM webhooks WHERE id = ?`, id)[0];
  if (!row) throw new TeamError(404, "That webhook is gone.");
  return row;
}

function readEvents(value: unknown): string {
  const asked = Array.isArray(value) ? value : [];
  const events = Object.keys(WEBHOOK_EVENTS).filter((id) => asked.includes(id));
  if (events.length === 0 || events.length !== asked.length) {
    throw new TeamError(400, "Choose what to send.");
  }
  return JSON.stringify(events);
}

const ONE = /^webhooks\/(\w+)$/;

const routes: Route[] = [
  {
    method: "GET",
    path: /^webhooks$/,
    can: "integration.manage",
    run({ ctx }) {
      const rows = ctx.sql.all<HookRow>(`SELECT * FROM webhooks ORDER BY created_at, id`);
      return { body: { webhooks: rows.map(toWebhook) } };
    },
  },
  {
    method: "POST",
    path: /^webhooks$/,
    can: "integration.manage",
    run({ ctx, body }, actor) {
      const name = text(body.name, "The name", 60);
      const url = publicUrl(body.url, ctx.outbound.local);
      const events = readEvents(body.events);
      const format = body.format ?? "json";
      if (format !== "json" && format !== "slack") throw new TeamError(400, "Unknown format.");
      const { n } = ctx.sql.all<{ n: number }>(`SELECT COUNT(*) AS n FROM webhooks`)[0]!;
      if (n >= MAX_WEBHOOKS) {
        throw new TeamError(409, `A team can have ${MAX_WEBHOOKS} webhooks. Delete one first.`);
      }
      const id = newId("w");
      ctx.sql.run(
        `INSERT INTO webhooks (id, name, host, sealed_url, format, events, created_at, secret_changed_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        id,
        name,
        url.host,
        seal(ctx, url.href),
        format,
        events,
        ctx.now(),
        ctx.now(),
      );
      ctx.record(actor, { action: "webhook.created", target: id, detail: { name, host: url.host } });
      const row = findHook(ctx, id);
      return {
        status: 201,
        body: { webhook: toWebhook(row), secret: `whsec_${signingSecret(ctx, row, 1)}` },
      };
    },
  },
  {
    method: "PATCH",
    path: ONE,
    can: "integration.manage",
    run({ ctx, params, body }, actor) {
      const row = findHook(ctx, params[0]!);
      const name = body.name === undefined ? row.name : text(body.name, "The name", 60);
      const url = body.url === undefined ? null : publicUrl(body.url, ctx.outbound.local);
      const events = body.events === undefined ? row.events : readEvents(body.events);
      const paused =
        typeof body.paused !== "boolean" ? row.paused : body.paused ? "by you" : "no";
      ctx.sql.run(
        `UPDATE webhooks SET name = ?, host = ?, sealed_url = ?, events = ?, paused = ?,
           failing_since = ? WHERE id = ?`,
        name,
        url?.host ?? row.host,
        url ? seal(ctx, url.href) : row.sealed_url,
        events,
        paused,
        paused === "no" && row.paused !== "no" ? null : row.failing_since,
        row.id,
      );
      const changed = [
        name !== row.name && "name",
        url && "address",
        events !== row.events && "events",
        paused !== row.paused && (paused === "no" ? "resumed" : "paused"),
      ].filter(Boolean);
      if (changed.length > 0) {
        ctx.record(actor, { action: "webhook.changed", target: row.id, detail: { name, changed } });
      }
      ctx.wakeAt(ctx.now());
      return { body: { webhook: toWebhook(findHook(ctx, row.id)) } };
    },
  },
  {
    method: "DELETE",
    path: ONE,
    can: "integration.manage",
    run({ ctx, params }, actor) {
      const row = findHook(ctx, params[0]!);
      ctx.sql.transaction(() => {
        ctx.sql.run(`DELETE FROM webhooks WHERE id = ?`, row.id);
        ctx.sql.run(`DELETE FROM webhook_deliveries WHERE webhook_id = ?`, row.id);
      });
      ctx.record(actor, { action: "webhook.deleted", target: row.id, detail: { name: row.name } });
      return { body: { ok: true } };
    },
  },
  {
    method: "POST",
    path: /^webhooks\/(\w+)\/secret$/,
    can: "integration.manage",
    run({ ctx, params }, actor) {
      const row = findHook(ctx, params[0]!);
      const version = row.secret_version + 1;
      ctx.sql.run(
        `UPDATE webhooks SET secret_version = ?, secret_changed_at = ? WHERE id = ?`,
        version,
        ctx.now(),
        row.id,
      );
      ctx.record(actor, { action: "webhook.secret_changed", target: row.id, detail: { name: row.name } });
      return { body: { secret: `whsec_${signingSecret(ctx, row, version)}` } };
    },
  },
  {
    method: "GET",
    path: /^webhooks\/(\w+)\/deliveries$/,
    can: "integration.manage",
    run({ ctx, params }) {
      const rows = ctx.sql.all<DeliveryRow>(
        `SELECT * FROM webhook_deliveries WHERE webhook_id = ? ORDER BY created_at DESC, id LIMIT 20`,
        findHook(ctx, params[0]!).id,
      );
      return { body: { deliveries: rows.map(toDelivery) } };
    },
  },
  {
    // Tried once, while the person waits. It works on a paused webhook too, to check a repair.
    method: "POST",
    path: /^webhooks\/(\w+)\/test$/,
    can: "integration.manage",
    async run({ ctx, params }, actor) {
      const hook = findHook(ctx, params[0]!);
      limitCalls(ctx, "webhook sends", 10);
      const entry = { id: 0, at: ctx.now(), actorId: actor.id, actorName: actor.name };
      const id = queue(ctx, hook, { ...entry, action: "webhook.test", target: hook.id, detail: {} });
      await attempt(ctx, hook, id, false);
      return { body: { delivery: toDelivery(findDelivery(ctx, id)!) } };
    },
  },
  {
    // The same message with the same id, so a receiver can tell it has seen it.
    method: "POST",
    path: /^webhooks\/(\w+)\/deliveries\/(\w+)\/send$/,
    can: "integration.manage",
    async run({ ctx, params }) {
      const hook = findHook(ctx, params[0]!);
      const row = findDelivery(ctx, params[1]!);
      if (row?.webhook_id !== hook.id) throw new TeamError(404, "That message is no longer kept.");
      limitCalls(ctx, "webhook sends", 10);
      await attempt(ctx, hook, row.id, row.status === "waiting");
      return { body: { delivery: toDelivery(findDelivery(ctx, row.id)!) } };
    },
  },
];

export const webhooks: TeamFeature = {
  name: "webhooks",
  schema: SCHEMA,
  routes,
  job: sendDue,
  /** Only writes messages down, next to the log entry; the job sends them. */
  onEvent(ctx, entry) {
    if (!Object.hasOwn(WEBHOOK_EVENTS, entry.action)) return;
    const hooks = ctx.sql
      .all<HookRow>(`SELECT * FROM webhooks WHERE paused = 'no'`)
      .filter((hook) => (JSON.parse(hook.events) as string[]).includes(entry.action));
    for (const hook of hooks) {
      queue(ctx, hook, entry);
      ctx.sql.run(
        `DELETE FROM webhook_deliveries WHERE webhook_id = ? AND status <> 'waiting' AND id NOT IN
         (SELECT id FROM webhook_deliveries WHERE webhook_id = ? ORDER BY created_at DESC LIMIT ?)`,
        hook.id,
        hook.id,
        KEEP_EACH,
      );
    }
    if (hooks.length > 0) ctx.wakeAt(ctx.now());
  },
};
