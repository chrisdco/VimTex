"use client";

import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { teamFetch } from "@/lib/team/client";
import type { TeamRoom } from "@/lib/team/contract";
import { can } from "@/lib/team/policy";
import { findRooms, type TeamRoomSort } from "@/lib/team/room-list";
import { ACCESS_WORDS, day } from "@/lib/team/words";
import { AddExistingRoom, NewRoom, teamRoomUrl } from "../AddRoom";
import { LeaveTeam } from "../LeaveTeam";
import { NoteHits } from "../NoteHits";
import { RoomPanel } from "../RoomPanel";
import "@/app/team/people.css";
import type { SectionProps } from "../sections";
import { ago, Block, CopyOnce, Empty, ErrorLine, SectionHead, StatusLine, useLoad } from "../ui";

export default function RoomsSection({ team }: SectionProps) {
  const { me } = team;
  const load = useCallback(
    async (signal: AbortSignal) => ({
      ...(await teamFetch<{ rooms: TeamRoom[] }>(team.id, "/rooms", { signal })),
      now: Date.now(),
    }),
    [team.id],
  );
  const { data, error, reload } = useLoad(load);
  const [adding, setAdding] = useState<"new" | "have" | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [addedBy, setAddedBy] = useState("");
  const [sort, setSort] = useState<TeamRoomSort>("opened");
  const [said, setSaid] = useState("");
  const [takenOut, setTakenOut] = useState<{ title: string; url: string } | null>(null);
  const search = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);

  const typed = useDeferredValue(query);
  const rooms = useMemo(() => data?.rooms ?? [], [data]);
  const shown = useMemo(() => findRooms(rooms, { query: typed, addedBy, sort }), [rooms, typed, addedBy, sort]);
  const adders = useMemo(
    () => [...new Map(rooms.map((r) => [r.addedBy, r.addedByName]))].sort((a, b) => a[1].localeCompare(b[1])),
    [rooms],
  );
  useRoomKeys(search, list);

  const mayAdd = can(me.role, "room.add", team.settings);
  return (
    <>
      <SectionHead
        title="Rooms"
        intro={
          me.role === "guest"
            ? `You are a guest here and see only rooms shared with you.${me.endsAt ? ` Your access ends after ${day(me.endsAt)}.` : ""}`
            : mayAdd
              ? "Open a room with your place in the team. No link needed."
              : "Only owners and admins can add rooms to this team."
        }
      >
        {mayAdd ? (
          <>
            <button
              type="button"
              className="vt-team-btn"
              aria-expanded={adding === "have"}
              onClick={() => setAdding(adding === "have" ? null : "have")}
            >
              Add a room you have
            </button>
            <button
              type="button"
              className="vt-team-btn vt-team-btn--solid"
              aria-expanded={adding === "new"}
              onClick={() => setAdding(adding === "new" ? null : "new")}
            >
              New room
            </button>
          </>
        ) : null}
      </SectionHead>
      {adding === "new" ? <NewRoom team={team} onClose={() => setAdding(null)} /> : null}
      {adding === "have" && data ? (
        <AddExistingRoom
          team={team}
          known={new Set(rooms.map((r) => r.id))}
          onClose={() => setAdding(null)}
          onAdded={(title) => {
            setAdding(null);
            setSaid(`Added “${title}”.`);
            reload();
          }}
        />
      ) : null}
      <StatusLine>{said}</StatusLine>
      {takenOut ? (
        <div className="vt-team-panel">
          <CopyOnce
            label={`Edit link for “${takenOut.title}”`}
            value={takenOut.url}
            note="The room left the team and its old links have stopped. Save this link: it is the only way in. This browser also keeps it in Your rooms."
          />
          <div className="vt-team-actions">
            <a href={takenOut.url} className="vt-team-btn">
              Open the room
            </a>
            <button type="button" className="vt-team-btn vt-team-btn--quiet" onClick={() => setTakenOut(null)}>
              I saved it
            </button>
          </div>
        </div>
      ) : null}
      <ErrorLine>{error}</ErrorLine>

      {!data ? (
        error ? null : <p role="status">Loading rooms…</p>
      ) : rooms.length === 0 ? (
        <Empty title="No rooms yet">
          <p>
            {me.role === "guest"
              ? "Nobody has shared a room with you yet. Ask the person who invited you."
              : mayAdd
                ? "Make a new room, or add one you already have. Everyone in the team then finds it here."
                : "Rooms show up here when an owner or admin adds them."}
          </p>
        </Empty>
      ) : (
        <>
          <div className="vt-team-tools">
            <input
              ref={search}
              type="search"
              className="vt-team-input"
              placeholder="Title, person, date or words in a note"
              aria-label="Search rooms"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Escape" && !query) e.currentTarget.blur();
              }}
            />
            {adders.length > 1 ? (
              <select
                className="vt-team-input"
                aria-label="Added by"
                value={addedBy}
                onChange={(e) => setAddedBy(e.target.value)}
              >
                <option value="">Added by anyone</option>
                {adders.map(([id, name]) => (
                  <option key={id} value={id}>
                    Added by {name}
                  </option>
                ))}
              </select>
            ) : null}
            <select
              className="vt-team-input"
              aria-label="Sort rooms"
              value={sort}
              onChange={(e) => setSort(e.target.value as TeamRoomSort)}
            >
              <option value="opened">Last opened first</option>
              <option value="changed">Last changed first</option>
              <option value="added">Newest first</option>
              <option value="title">By title</option>
            </select>
          </div>
          <p className="vt-team-count">
            <span role="status">
              {shown.length} room{shown.length === 1 ? "" : "s"}
            </span>
            <span className="vt-team-keys">
              <kbd>j</kbd> <kbd>k</kbd> to move, <kbd>/</kbd> to search
            </span>
          </p>
          {shown.length === 0 ? (
            <Empty title="No title, person or date matches">
              <button
                type="button"
                className="vt-team-btn"
                onClick={() => {
                  setQuery("");
                  setAddedBy("");
                  search.current?.focus();
                }}
              >
                Show all rooms
              </button>
            </Empty>
          ) : (
            <ul ref={list} className="vt-team-rows vt-team-rooms" aria-label="Rooms">
              {shown.map((room) => (
                <li key={room.id} data-room={room.id}>
                  <div className="vt-team-row vt-room-row">
                    <p>
                      {/* A full load, as with a pasted link: the editor reads its room on start. */}
                      <a href={teamRoomUrl(team.id, room.id)}>{room.title}</a>
                      <small>
                        Added by {room.addedByName}, {day(room.addedAt)}
                      </small>
                    </p>
                    <span>
                      {sort === "changed" && room.changedAt
                        ? `Changed ${ago(room.changedAt, data.now)}`
                        : room.openedAt
                          ? `Opened ${ago(room.openedAt, data.now)}`
                          : "Not opened yet"}
                    </span>
                    <span>{ACCESS_WORDS[room.access]}</span>
                    <button
                      type="button"
                      className="vt-team-btn vt-team-btn--quiet"
                      aria-expanded={open === room.id}
                      onClick={() => setOpen(open === room.id ? null : room.id)}
                    >
                      {open === room.id ? "Close" : "Details"}
                      <span className="sr-only"> of {room.title}</span>
                    </button>
                  </div>
                  {open === room.id ? (
                    <RoomPanel
                      team={team}
                      room={room}
                      onChanged={reload}
                      onTrashed={() => {
                        setOpen(null);
                        reload();
                      }}
                      onRemoved={(title, url) => {
                        setOpen(null);
                        setTakenOut({ title, url });
                        reload();
                        window.scrollTo({ top: 0 });
                      }}
                    />
                  ) : null}
                </li>
              ))}
            </ul>
          )}
          <NoteHits teamId={team.id} role={me.role} query={typed} />
        </>
      )}
      {/* Guests have no People page, where everyone else finds this. */}
      {me.role === "guest" ? (
        <Block title="Leave">
          <LeaveTeam team={team} />
        </Block>
      ) : null}
    </>
  );
}

/** j / k move through the list and / goes to search, as on Your rooms. */
function useRoomKeys(
  search: React.RefObject<HTMLInputElement | null>,
  list: React.RefObject<HTMLUListElement | null>,
) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || e.defaultPrevented) return;
      const target = e.target instanceof HTMLElement ? e.target : null;
      if (target?.matches("input, select, textarea, [contenteditable]")) return;
      if (e.key === "/") {
        e.preventDefault();
        search.current?.focus();
        return;
      }
      if (e.key !== "j" && e.key !== "k") return;
      const links = [...(list.current?.querySelectorAll<HTMLElement>(".vt-room-row a") ?? [])];
      if (links.length === 0) return;
      e.preventDefault();
      const row = target?.closest("[data-room]");
      const at = links.findIndex((link) => row?.contains(link));
      const next = at < 0 ? 0 : at + (e.key === "j" ? 1 : -1);
      links[Math.max(0, Math.min(links.length - 1, next))]!.focus();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [search, list]);
}
