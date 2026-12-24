"use client";

import { useEffect, useState } from "react";
import { teamFetch } from "@/lib/team/client";
import type { NoteSearch } from "@/lib/team/data";
import type { TeamRole } from "@/lib/team/policy";
import { teamRoomUrl } from "./AddRoom";
import { ago, Block, ErrorLine } from "./ui";

const MIN_LETTERS = 2;

/** What a search finds inside the notes, under the rooms it finds by title. */
export function NoteHits({ teamId, role, query }: { teamId: string; role: TeamRole; query: string }) {
  const words = query.trim();
  const [found, setFound] = useState<(NoteSearch & { words: string; now: number }) | null>(null);
  const [error, setError] = useState<{ words: string; text: string } | null>(null);

  useEffect(() => {
    if (words.length < MIN_LETTERS) return;
    const stop = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    const ask = async () => {
      try {
        const result = await teamFetch<NoteSearch>(teamId, `/search?q=${encodeURIComponent(words)}`, {
          signal: stop.signal,
        });
        setFound({ ...result, words, now: Date.now() });
        // The first search in a team starts the reading.
        if (result.waiting > 0) timer = setTimeout(ask, 3000);
      } catch (err) {
        if (stop.signal.aborted) return;
        setError({ words, text: err instanceof Error ? err.message : "The notes could not be searched." });
      }
    };
    timer = setTimeout(ask, 250);
    return () => {
      clearTimeout(timer);
      stop.abort();
    };
  }, [teamId, words]);

  if (words.length < MIN_LETTERS) return null;
  const failed = error?.words === words ? error.text : null;
  const now = found?.words === words ? found : null;
  return (
    <Block
      title="In the notes"
      intro={`A note is read ten minutes after its room was opened, and then once a day while it is in use.${
        role === "owner" || role === "admin" ? " Rooms that nobody shared with you are left out." : ""
      }`}
    >
      <ErrorLine>{failed}</ErrorLine>
      <p role="status" className="vt-team-count">
        {failed
          ? ""
          : !now
            ? "Searching…"
            : now.hits.length === 0
              ? "No note has these words."
              : `${now.hits.length + now.more} note${now.hits.length + now.more === 1 ? "" : "s"}${
                  now.more ? `, the first ${now.hits.length} shown` : ""
                }`}
        {now?.waiting ? ` Still reading ${now.waiting} more…` : ""}
      </p>
      {now && now.hits.length > 0 ? (
        <ul className="vt-team-rows" aria-label="Notes with these words">
          {now.hits.map((hit) => (
            <li key={hit.id}>
              <div className="vt-team-row vt-note-hit">
                <p>
                  <a href={teamRoomUrl(teamId, hit.id)}>{hit.title}</a>
                  <small className="vt-team-mono">
                    {hit.before}
                    <mark>{hit.match}</mark>
                    {hit.after}
                  </small>
                </p>
                <span>As of {ago(hit.readAt, now.now)}</span>
              </div>
            </li>
          ))}
        </ul>
      ) : null}
    </Block>
  );
}
