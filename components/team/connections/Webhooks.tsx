"use client";

import { useCallback, useState } from "react";
import { teamFetch } from "@/lib/team/client";
import { WEBHOOK_EVENTS, type Delivery, type Webhook, type WebhookFormat } from "@/lib/team/connect";
import { Block, ConfirmButton, CopyOnce, ErrorLine, Field, useLoad, when } from "../ui";
import { useAct } from "./act";
import { Checks } from "./Checks";

const EVENTS = Object.entries(WEBHOOK_EVENTS).map(([id, e]) => ({ id, label: e.label }));
const eventLabel = (id: string) => WEBHOOK_EVENTS[id]?.label ?? "Test";

type Draft = { name: string; url?: string; format: WebhookFormat; events: string[] };

export function Webhooks({ teamId }: { teamId: string }) {
  const load = useCallback(
    (signal: AbortSignal) => teamFetch<{ webhooks: Webhook[] }>(teamId, "/webhooks", { signal }),
    [teamId],
  );
  const list = useLoad(load);
  const [adding, setAdding] = useState(false);
  const [secret, setSecret] = useState<{ name: string; value: string } | null>(null);
  const { busy, error, act } = useAct();

  return (
    <Block
      title="Webhooks"
      intro="A webhook tells another service when something happens here. Messages hold names and titles, never the text of a note. Each one is signed, so the receiver can check that it came from this team."
    >
      <ErrorLine>{error ?? list.error}</ErrorLine>
      {secret ? (
        <div className="vt-conn-new" role="status">
          <CopyOnce
            label={`Signing secret for ${secret.name}`}
            value={secret.value}
            note="Copy it now. It is shown only this once. The receiver uses it to check messages. Slack doesn't need it."
          />
          <button type="button" className="vt-team-btn" onClick={() => setSecret(null)}>
            Done
          </button>
        </div>
      ) : adding ? (
        <WebhookForm
          busy={busy}
          submit="Add webhook"
          onCancel={() => setAdding(false)}
          onSubmit={(body) =>
            act(async () => {
              const made = await teamFetch<{ secret: string }>(teamId, "/webhooks", { method: "POST", body });
              setSecret({ name: body.name, value: made.secret });
              setAdding(false);
              list.reload();
            })
          }
        />
      ) : (
        <button type="button" className="vt-team-btn" onClick={() => setAdding(true)}>
          New webhook
        </button>
      )}
      {list.data?.webhooks.length === 0 ? <p className="vt-team-note">No webhooks yet.</p> : null}
      <ul className="vt-conn-list">
        {list.data?.webhooks.map((hook) => (
          <Row
            key={hook.id}
            teamId={teamId}
            hook={hook}
            reload={list.reload}
            onSecret={(value) => setSecret({ name: hook.name, value })}
          />
        ))}
      </ul>
    </Block>
  );
}

function Row({
  teamId,
  hook,
  reload,
  onSecret,
}: {
  teamId: string;
  hook: Webhook;
  reload: () => void;
  onSecret: (secret: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const [round, setRound] = useState(0);
  const { busy, error, act } = useAct();
  const path = `/webhooks/${hook.id}`;
  const change = (body: object) =>
    act(async () => {
      await teamFetch(teamId, path, { method: "PATCH", body });
      setEditing(false);
      reload();
    });

  return (
    <li className="vt-conn-hook">
      <div>
        <strong>{hook.name}</strong>
        <p>
          To {hook.host}
          {hook.format === "slack" ? ", in Slack's format" : ""}. {hook.events.map(eventLabel).join(", ")}.
        </p>
        {hook.paused === "by you" ? <p>Paused. What happens now is not sent later.</p> : null}
        {hook.paused === "failing" ? (
          <p className="vt-team-error">
            Paused, because nothing has got through since {when(hook.failingSince)}. Repair the
            receiver, send a test, then resume.
          </p>
        ) : null}
        {hook.paused === "no" && hook.failingSince !== null ? (
          <p className="vt-team-error">
            Failing since {when(hook.failingSince)}. It pauses after a day without one success.
          </p>
        ) : null}
      </div>
      <ErrorLine>{error}</ErrorLine>
      {editing ? (
        <WebhookForm
          hook={hook}
          busy={busy}
          submit="Save"
          onCancel={() => setEditing(false)}
          onSubmit={change}
        />
      ) : (
        <div className="vt-conn-actions">
          <button
            type="button"
            className="vt-team-btn"
            disabled={busy}
            onClick={() =>
              void act(async () => {
                await teamFetch(teamId, `${path}/test`, { method: "POST", body: {} });
                setOpen(true);
                setRound((n) => n + 1);
                reload();
              })
            }
          >
            {busy ? "Working…" : "Send a test"}
          </button>
          <button type="button" className="vt-team-btn" aria-expanded={open} onClick={() => setOpen(!open)}>
            Recent messages
          </button>
          <button
            type="button"
            className="vt-team-btn vt-team-btn--quiet"
            disabled={busy}
            onClick={() => void change({ paused: hook.paused === "no" })}
          >
            {hook.paused === "no" ? "Pause" : "Resume"}
          </button>
          <button type="button" className="vt-team-btn vt-team-btn--quiet" onClick={() => setEditing(true)}>
            Edit
          </button>
          <ConfirmButton
            question="The old secret works for one more day."
            confirm="Make a new secret"
            onConfirm={() =>
              void act(async () => {
                const { secret } = await teamFetch<{ secret: string }>(teamId, `${path}/secret`, {
                  method: "POST",
                  body: {},
                });
                onSecret(secret);
              })
            }
          >
            New secret
          </ConfirmButton>
          <ConfirmButton
            question="Its message list goes too."
            confirm={`Delete ${hook.name}`}
            onConfirm={() =>
              void act(async () => {
                await teamFetch(teamId, path, { method: "DELETE" });
                reload();
              })
            }
          >
            Delete
          </ConfirmButton>
        </div>
      )}
      {open ? <Deliveries key={round} teamId={teamId} path={path} onSent={reload} /> : null}
    </li>
  );
}

function outcome(d: Delivery): string {
  const tries = `${d.tries} ${d.tries === 1 ? "try" : "tries"}`;
  if (d.status === "sent") return d.tries > 1 ? `Sent after ${tries}` : "Sent";
  if (d.status === "failed") return `Failed after ${tries}. ${d.problem ?? ""}`;
  return d.problem ? `${d.problem} Next try ${when(d.nextAt)}` : "Waiting to be sent";
}

function Deliveries({ teamId, path, onSent }: { teamId: string; path: string; onSent: () => void }) {
  const load = useCallback(
    (signal: AbortSignal) =>
      teamFetch<{ deliveries: Delivery[] }>(teamId, `${path}/deliveries`, { signal }),
    [teamId, path],
  );
  const { data, error, reload } = useLoad(load);
  const sending = useAct();
  if (!data) return error ? <ErrorLine>{error}</ErrorLine> : <p className="vt-team-note">Loading…</p>;
  return (
    <div className="vt-conn-sent">
      <ErrorLine>{sending.error ?? error}</ErrorLine>
      {data.deliveries.length === 0 ? (
        <p className="vt-team-note">Nothing sent yet. Send a test to try it.</p>
      ) : (
        <table>
          <caption>The last 20 messages. They are kept for 14 days.</caption>
          <thead>
            <tr>
              <th scope="col">When</th>
              <th scope="col">About</th>
              <th scope="col">Result</th>
              <th scope="col">
                <span className="sr-only">Send again</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {data.deliveries.map((d) => (
              <tr key={d.id}>
                <td>{when(d.createdAt)}</td>
                <td>{eventLabel(d.event)}</td>
                <td className={d.status === "failed" ? "vt-team-error" : undefined}>{outcome(d)}</td>
                <td>
                  <button
                    type="button"
                    className="vt-team-btn vt-team-btn--quiet"
                    disabled={sending.busy}
                    onClick={() =>
                      void sending.act(async () => {
                        await teamFetch(teamId, `${path}/deliveries/${d.id}/send`, { method: "POST", body: {} });
                        reload();
                        onSent();
                      })
                    }
                  >
                    {d.status === "waiting" ? "Send now" : "Send again"}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <button type="button" className="vt-team-btn vt-team-btn--quiet" onClick={reload}>
        Refresh
      </button>
    </div>
  );
}

function WebhookForm({
  hook,
  busy,
  submit,
  onSubmit,
  onCancel,
}: {
  hook?: Webhook;
  busy: boolean;
  submit: string;
  onSubmit: (draft: Draft) => void;
  onCancel: () => void;
}) {
  const [name, setName] = useState(hook?.name ?? "");
  const [url, setUrl] = useState("");
  const [format, setFormat] = useState<WebhookFormat>(hook?.format ?? "json");
  const [events, setEvents] = useState<string[]>(hook?.events ?? ["room.added", "member.joined"]);
  return (
    <form
      className="vt-conn-new"
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit({ name, format, events, ...(url.trim() ? { url: url.trim() } : {}) });
      }}
    >
      <Field label="Name">
        <input
          autoFocus
          required
          maxLength={60}
          className="vt-team-input"
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
      </Field>
      <Field
        label="Address"
        hint={
          hook
            ? `Leave this empty to keep the address at ${hook.host}. It is not shown, because an address can be a secret.`
            : "It must start with https:// and be reachable from the internet."
        }
      >
        <input
          type="url"
          required={!hook}
          className="vt-team-input"
          placeholder="https://"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
        />
      </Field>
      {hook ? null : (
        <Field label="Format" hint="Slack's format is one sentence, for a Slack incoming webhook.">
          <select
            className="vt-team-input vt-conn-short"
            value={format}
            onChange={(e) => setFormat(e.target.value as WebhookFormat)}
          >
            <option value="json">Signed JSON</option>
            <option value="slack">Slack</option>
          </select>
        </Field>
      )}
      <Checks legend="Send a message when" options={EVENTS} value={events} onChange={setEvents} />
      <div className="vt-team-actions">
        <button
          type="submit"
          className="vt-team-btn vt-team-btn--solid"
          disabled={busy || !name.trim() || events.length === 0}
        >
          {submit}
        </button>
        <button type="button" className="vt-team-btn vt-team-btn--quiet" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}
