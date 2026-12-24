"use client";

import "@/app/team/usage.css";
import { useCallback, useState } from "react";
import { teamFetch } from "@/lib/team/client";
import type { TeamInfo } from "@/lib/team/contract";
import type { TrashedRoom } from "@/lib/team/data";
import { can } from "@/lib/team/policy";
import { Block, ConfirmButton, ErrorLine, useLoad } from "../ui";

export const day = (time: number) => new Date(time).toLocaleDateString(undefined, { dateStyle: "medium" });

/** For any list of rooms. The person who added a room and admins may use it. */
export function MoveToTrash({
  teamId,
  room,
  onDone,
}: {
  teamId: string;
  room: { id: string; title: string };
  onDone: () => void;
}) {
  const [error, setError] = useState<string | null>(null);
  return (
    <>
      <ConfirmButton
        question={`Move “${room.title}” to trash? Its links stop now. It can be restored for 30 days.`}
        confirm="Move to trash"
        onConfirm={() =>
          void teamFetch(teamId, `/rooms/${room.id}/trash`, { method: "POST" }).then(onDone, (err: Error) =>
            setError(err.message),
          )
        }
      >
        Move to trash
      </ConfirmButton>
      <ErrorLine>{error}</ErrorLine>
    </>
  );
}

export function TrashBlock({ team, onChange }: { team: TeamInfo; onChange?: () => void }) {
  const load = useCallback(
    (signal: AbortSignal) => teamFetch<{ rooms: TrashedRoom[] }>(team.id, "/trash", { signal }),
    [team.id],
  );
  const { data, error, reload } = useLoad(load);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState("");
  const act = async (room: TrashedRoom, path: string, method: "POST" | "DELETE") => {
    setBusy(room.id);
    setProblem(null);
    await teamFetch(team.id, path, { method }).then(onChange, (err: Error) => setProblem(err.message));
    reload();
    setBusy("");
  };
  return (
    <Block
      title="Trash"
      intro="Rooms stay here for 30 days, then their text and versions are removed for good. Nobody can open them, but they still count towards storage. Admins see every room here; members see the ones they added or removed."
    >
      <ErrorLine>{problem ?? error}</ErrorLine>
      {data && data.rooms.length === 0 ? <p className="vt-usage-gap">The trash is empty.</p> : null}
      <ul className="vt-usage-list">
        {data?.rooms.map((room) => (
          <li key={room.id}>
            <div>
              {room.title}
              <small>
                {room.byName}, {day(room.trashedAt)}. Gone on {day(room.goneAt)}.
              </small>
            </div>
            <div className="vt-team-actions">
              <button
                type="button"
                className="vt-team-btn"
                aria-label={`Restore ${room.title}`}
                disabled={busy === room.id}
                onClick={() => void act(room, `/trash/${room.id}/restore`, "POST")}
              >
                Restore
              </button>
              {can(team.me.role, "room.manage") ? (
                <ConfirmButton
                  question="Delete it now? This can't be undone."
                  confirm="Delete for good"
                  onConfirm={() => void act(room, `/trash/${room.id}`, "DELETE")}
                >
                  Delete now
                </ConfirmButton>
              ) : null}
            </div>
          </li>
        ))}
      </ul>
    </Block>
  );
}
