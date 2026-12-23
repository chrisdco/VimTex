"use client";

import "@/app/team/usage.css";
import { useCallback, useState } from "react";
import { teamFetch } from "@/lib/team/client";
import type { TeamUsage } from "@/lib/team/data";
import { levelOf, readableBytes, type LimitKey } from "@/lib/team/plans";
import type { SectionProps } from "../sections";
import { Block, ErrorLine, SectionHead, useLoad } from "../ui";
import { ExportTeam } from "./ExportTeam";
import { MoveToTrash, TrashBlock } from "./Trash";
import { UnusedRooms } from "./UnusedRooms";

const LABELS: Partial<Record<LimitKey, { name: string; warning: string; full: string }>> = {
  people: {
    name: "People",
    warning: "Nearly full. Invites stop working when it is.",
    full: "Full. Nobody new can join until someone is removed.",
  },
  rooms: {
    name: "Rooms",
    warning: "Nearly full.",
    full: "Full. No room can be added. Every room that is here keeps working.",
  },
  invites: {
    name: "Open invites",
    warning: "Nearly full.",
    full: "Full. Cancel an invite before making another.",
  },
  storage: {
    name: "Storage for notes and versions",
    warning: "Nearly full.",
    full: "Full. No room can be added, but every room that is here keeps working and saving.",
  },
};

function Limits({ limits }: { limits: TeamUsage["limits"] }) {
  return (
    <div className="vt-usage">
      {limits.map(({ key, used, max }) => {
        const label = LABELS[key]!;
        const show = (n: number) => (key === "storage" ? readableBytes(n) : n.toLocaleString());
        const level = levelOf(used, max);
        return (
          <div key={key} className="vt-usage-row" data-level={level}>
            <span>{label.name}</span>
            <span>
              {show(used)}
              {max === null ? "" : ` of ${show(max)}`}
            </span>
            {max === null ? null : (
              <div className="vt-usage-bar" aria-hidden>
                <span style={{ width: `${Math.min(100, (used / max) * 100)}%` }} />
              </div>
            )}
            {level === "ok" ? null : <p>{label[level]}</p>}
          </div>
        );
      })}
    </div>
  );
}

export default function UsageSection({ team }: SectionProps) {
  const load = useCallback((signal: AbortSignal) => teamFetch<TeamUsage>(team.id, "/usage", { signal }), [team.id]);
  const { data, error, reload } = useLoad(load);
  // Raised when a room moves in or out of the trash, so every list below is read again.
  const [round, setRound] = useState(0);
  const changed = () => {
    setRound((n) => n + 1);
    reload();
  };
  return (
    <>
      <SectionHead
        title="Usage and data"
        intro="How much this team holds, and how to get it out or remove it. Owners and admins see this page."
      />
      <ErrorLine>{error}</ErrorLine>
      <Block
        title="Limits"
        intro="The same for every team on this server. At a limit only new things are refused; opening, editing and exporting always work."
      >
        {data ? <Limits limits={data.limits} /> : null}
        {data && data.waiting > 0 ? (
          <p className="vt-team-note">
            {data.waiting === 1 ? "One room is" : `${data.waiting} rooms are`} not measured yet, so storage will rise.
          </p>
        ) : null}
        {data && data.largest.length > 0 ? (
          <>
            <h3 className="vt-usage-gap">Largest rooms</h3>
            <ul className="vt-usage-list">
              {data.largest.map((room) => (
                <li key={room.id}>
                  <div>
                    {room.title}
                    <small>{readableBytes(room.bytes)}</small>
                  </div>
                  <MoveToTrash teamId={team.id} room={room} onDone={changed} />
                </li>
              ))}
            </ul>
          </>
        ) : null}
      </Block>
      <Block
        title="Last 7 days"
        intro="Totals only, kept in this team's own database for 90 days. They don't say who, and are sent nowhere."
      >
        <table className="vt-usage-table">
          <thead>
            <tr>
              <th scope="col">Day (UTC)</th>
              <th scope="col">People active</th>
              <th scope="col">Rooms opened</th>
              <th scope="col">Exports</th>
            </tr>
          </thead>
          <tbody>
            {data?.days.map((d) => (
              <tr key={d.day}>
                <th scope="row">
                  {new Date(d.day).toLocaleDateString(undefined, {
                    weekday: "short",
                    day: "numeric",
                    month: "short",
                    timeZone: "UTC",
                  })}
                </th>
                <td>{d.peopleActive}</td>
                <td>{d.roomsOpened}</td>
                <td>{d.exports}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Block>
      <Block
        title="Export"
        intro="One zip with every note, a list of versions, people, settings and the activity log. Links and sign-ins are left out. Owners and admins can export, and it is written in the activity log."
      >
        <ExportTeam team={team} onDone={reload} />
      </Block>
      <TrashBlock key={`trash${round}`} team={team} onChange={changed} />
      <UnusedRooms key={`unused${round}`} team={team} />
    </>
  );
}
