"use client";

import { useState } from "react";
import { createRoomId } from "@/lib/collab";
import { clearRoomAccess, loadRoomAccess } from "@/lib/room-access";
import { ensureRoomCapabilities } from "@/lib/room-auth";
import { buildRoomRows, openedLabel, sortRoomRows } from "@/lib/room-library";
import { loadRoomsState } from "@/lib/room-library-storage";
import { teamFetch } from "@/lib/team/client";
import { LINK_POLICIES, linksWider, type LinkPolicy, type TeamInfo } from "@/lib/team/contract";
import { ErrorLine, Field, useAction } from "./ui";

export function teamRoomUrl(teamId: string, roomId: string): string {
  return `/?${new URLSearchParams({ room: roomId, team: teamId })}`;
}

/** Makes an ordinary room, hands it to the team, and opens it. */
export function NewRoom({ team, onClose }: { team: TeamInfo; onClose: () => void }) {
  const [title, setTitle] = useState("");
  const { busy, error, run } = useAction();
  const make = () =>
    run(async () => {
      const roomId = createRoomId();
      const { edit } = await ensureRoomCapabilities(roomId, { edit: null });
      try {
        await teamFetch(team.id, "/rooms", { method: "POST", body: { roomId, edit, title } });
      } finally {
        // The team opens it from now on. If that failed, an empty room is not worth keeping.
        clearRoomAccess(roomId);
      }
      window.location.assign(teamRoomUrl(team.id, roomId));
    });
  return (
    <form
      className="vt-team-panel"
      aria-label="New room"
      onSubmit={(e) => {
        e.preventDefault();
        void make();
      }}
    >
      <Field label="Title" hint="Shown in this list. You can change it later.">
        <input
          autoFocus
          required
          maxLength={120}
          className="vt-team-input"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
        />
      </Field>
      <ErrorLine>{error}</ErrorLine>
      <div className="vt-team-actions">
        <button type="submit" disabled={busy} className="vt-team-btn vt-team-btn--solid">
          {busy ? "Making the room…" : "Make and open"}
        </button>
        <button type="button" className="vt-team-btn vt-team-btn--quiet" onClick={onClose}>
          Close
        </button>
      </div>
    </form>
  );
}

/** What happens to the links people already have. */
const OLD_LINKS: Record<LinkPolicy, { label: string; effect: string }> = {
  off: {
    label: "Stop working",
    effect: "Every link you shared stops now, and anyone inside through one is disconnected. Only people in this team can open the room.",
  },
  view: {
    label: "Can only view",
    effect: "View links and embeds keep working. Edit links stop, and people inside through one are disconnected.",
  },
  edit: {
    label: "Keep working",
    effect: "Anyone who has a link keeps the access it gives, even if they are not in this team.",
  },
};

/** Moves a room this browser can edit into the team. */
export function AddExistingRoom({
  team,
  known,
  onAdded,
  onClose,
}: {
  team: TeamInfo;
  known: ReadonlySet<string>;
  onAdded: (title: string) => void;
  onClose: () => void;
}) {
  const [{ rooms, now }] = useState(() => ({
    rooms: sortRoomRows(buildRoomRows(loadRoomsState()), "opened").filter(
      (row) => row.access === "edit" && !known.has(row.id),
    ),
    now: Date.now(),
  }));
  const [roomId, setRoomId] = useState(rooms[0]?.id ?? "");
  const [typed, setTyped] = useState<string | null>(null);
  const [links, setLinks] = useState<LinkPolicy>(team.settings.defaultLinkPolicy);
  const { busy, error, run } = useAction();
  const suggested = rooms.find((r) => r.id === roomId)?.label ?? "";
  const title = typed ?? suggested;

  if (rooms.length === 0) {
    return (
      <div className="vt-team-panel">
        <p>
          This browser holds no room you can edit that isn’t in the team already. Open the room here
          with its edit link first, then come back.
        </p>
        <div className="vt-team-actions">
          <button type="button" className="vt-team-btn" onClick={onClose}>
            Close
          </button>
        </div>
      </div>
    );
  }
  const add = () =>
    run(async () => {
      const edit = loadRoomAccess(roomId)?.edit;
      await teamFetch(team.id, "/rooms", { method: "POST", body: { roomId, edit, title, linkPolicy: links } });
      // This browser's own edit link has stopped with the others.
      if (links !== "edit") clearRoomAccess(roomId);
      onAdded(title);
    });
  return (
    <form
      className="vt-team-panel"
      aria-label="Add a room you have"
      onSubmit={(e) => {
        e.preventDefault();
        void add();
      }}
    >
      <div className="vt-team-fields">
        <Field label="Room" hint="Rooms this browser can edit.">
          <select
            autoFocus
            className="vt-team-input"
            value={roomId}
            onChange={(e) => {
              setRoomId(e.target.value);
              setTyped(null);
            }}
          >
            {rooms.map((r) => (
              <option key={r.id} value={r.id}>
                {r.label}, opened {openedLabel(r.openedAt, now).toLowerCase()}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Title in the team">
          <input
            required
            maxLength={120}
            className="vt-team-input"
            value={title}
            onChange={(e) => setTyped(e.target.value)}
          />
        </Field>
        <Field label="Links you already shared" hint={OLD_LINKS[links].effect}>
          <select
            className="vt-team-input"
            value={links}
            onChange={(e) => setLinks(e.target.value as LinkPolicy)}
          >
            {LINK_POLICIES.filter((p) => !linksWider(p, team.settings.maxLinkPolicy)).map((p) => (
              <option key={p} value={p}>
                {OLD_LINKS[p].label}
              </option>
            ))}
          </select>
        </Field>
      </div>
      <ErrorLine>{error}</ErrorLine>
      <div className="vt-team-actions">
        <button type="submit" disabled={busy} className="vt-team-btn vt-team-btn--solid">
          {busy ? "Adding the room…" : "Add to the team"}
        </button>
        <button type="button" className="vt-team-btn vt-team-btn--quiet" onClick={onClose}>
          Close
        </button>
      </div>
    </form>
  );
}
