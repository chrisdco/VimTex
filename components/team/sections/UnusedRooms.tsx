"use client";

import "@/app/team/usage.css";
import { useCallback, useState } from "react";
import { teamFetch } from "@/lib/team/client";
import type { TeamInfo } from "@/lib/team/contract";
import { RETENTION_DAYS, type Retention } from "@/lib/team/data";
import { Block, ConfirmButton, ErrorLine, Field, useLoad } from "../ui";
import { day } from "./Trash";

const SHOWN = 20;

/** The rule that moves unused rooms to trash. Choosing a time only shows what it would do. */
export function UnusedRooms({ team }: { team: TeamInfo }) {
  const [days, setDays] = useState<number>(365);
  const [problem, setProblem] = useState<string | null>(null);
  const load = useCallback(
    async (signal: AbortSignal) => {
      const now = await teamFetch<Retention>(team.id, "/retention", { signal });
      return now.days ? now : teamFetch<Retention>(team.id, `/retention?days=${days}`, { signal });
    },
    [team.id, days],
  );
  const { data, error, reload } = useLoad(load);
  const send = (path: string, body: object) => {
    setProblem(null);
    void teamFetch(team.id, path, { method: "POST", body }).then(reload, (err: Error) => setProblem(err.message));
  };
  const on = data?.days ?? null;
  const count = data?.touches.length ?? 0;
  return (
    <Block
      title="Unused rooms"
      intro="An optional rule that moves rooms nobody uses to trash. A room is in use when a member opens it or its text changes. The activity log warns 14 days before a room moves."
    >
      <ErrorLine>{problem ?? error}</ErrorLine>
      {data && on === null ? (
        <div className="vt-usage-form">
          <Field label="Move rooms to trash after">
            <select className="vt-team-input" value={days} onChange={(e) => setDays(Number(e.target.value))}>
              {RETENTION_DAYS.map((d) => (
                <option key={d} value={d}>
                  {d} days without use
                </option>
              ))}
            </select>
          </Field>
          <ConfirmButton
            question={`Turn it on for rooms unused for ${days} days?`}
            confirm="Turn on"
            onConfirm={() => send("/retention", { days })}
          >
            Turn on this rule
          </ConfirmButton>
        </div>
      ) : null}
      {data ? (
        <>
          <p className="vt-usage-gap">
            {on !== null ? `The rule is on: rooms move to trash after ${on} days without use. ` : "The rule is off. "}
            {count === 0
              ? `${on !== null ? "No room is" : "If you turn it on, no room would be"} due in the next 14 days.`
              : `${on !== null ? "" : "If you turn it on, "}${count} ${count === 1 ? "room" : "rooms"} ${
                  on !== null ? "will" : "would"
                } move to trash unless somebody uses ${count === 1 ? "it" : "them"}:`}
          </p>
          <ul className="vt-usage-list">
            {data.touches.slice(0, SHOWN).map((room) => (
              <li key={room.id}>
                <div>
                  {room.title}
                  <small>
                    Last used {day(room.usedAt)}. Moves on {day(room.movesAt)} or later.
                  </small>
                </div>
                <button
                  type="button"
                  className="vt-team-btn"
                  aria-label={`Always keep ${room.title}`}
                  onClick={() => send("/retention/keep", { roomId: room.id, keep: true })}
                >
                  Always keep
                </button>
              </li>
            ))}
          </ul>
          {count > SHOWN ? <p className="vt-team-note">And {count - SHOWN} more.</p> : null}
          {data.kept.length > 0 ? (
            <>
              <h3 className="vt-usage-gap">Always kept</h3>
              <ul className="vt-usage-list">
                {data.kept.map((room) => (
                  <li key={room.id}>
                    <div>{room.title}</div>
                    <button
                      type="button"
                      className="vt-team-btn vt-team-btn--quiet"
                      aria-label={`Stop keeping ${room.title}`}
                      onClick={() => send("/retention/keep", { roomId: room.id, keep: false })}
                    >
                      Stop keeping
                    </button>
                  </li>
                ))}
              </ul>
            </>
          ) : null}
          {on !== null ? (
            <button type="button" className="vt-team-btn vt-usage-gap" onClick={() => send("/retention", { days: null })}>
              Turn off
            </button>
          ) : null}
          {data.serverExpires ? (
            <p className="vt-team-note">
              Apart from this rule, this server removes a room that no member opens for 30 days. “Always keep” does not
              change that.
            </p>
          ) : null}
        </>
      ) : null}
    </Block>
  );
}
