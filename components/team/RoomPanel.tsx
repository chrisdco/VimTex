"use client";

import { useCallback, useState } from "react";
import { buildRoomUrl } from "@/lib/room-auth";
import { teamFetch } from "@/lib/team/client";
import {
  LINK_POLICIES,
  linksWider,
  type LinkPolicy,
  type TeamInfo,
  type TeamMember,
  type TeamRoom,
} from "@/lib/team/contract";
import { roomAccessFor, type RoomAccess } from "@/lib/team/policy";
import { takeRoomOut } from "@/lib/team/take-out";
import { ACCESS_WORDS, LINK_WORDS, ROLE_WORDS } from "@/lib/team/words";
import { MoveToTrash } from "./sections/Trash";
import { ConfirmButton, CopyOnce, ErrorLine, Field, StatusLine, useAction, useLoad } from "./ui";

type Detail = {
  room: TeamRoom;
  canManage: boolean;
  grants: { memberId: string; access: RoomAccess }[];
  members: TeamMember[];
};

const LINK_EFFECTS: Record<LinkPolicy, string> = {
  off: "Only people in this team can open the room. Embeds stop too.",
  view: "Anyone with the view link can read, without being in the team. Edit links don’t work.",
  edit: "Anyone with an edit link can change the note, without being in the team.",
};
const DEFAULT_EFFECTS: Record<RoomAccess, string> = {
  none: "Only people shared with by name can open it. Owners and admins always can.",
  view: "Every member can read it. Guests need to be shared with by name.",
  edit: "Every member can change it. Guests need to be shared with by name.",
};

/** Who can open one room and why, its links, its title, and taking it out. */
export function RoomPanel({
  team,
  room,
  onChanged,
  onRemoved,
  onTrashed,
}: {
  team: TeamInfo;
  room: TeamRoom;
  onChanged: () => void;
  onRemoved: (title: string, url: string) => void;
  onTrashed: () => void;
}) {
  const path = `/rooms/${room.id}`;
  const load = useCallback(
    async (signal: AbortSignal): Promise<Detail> => {
      const detail = await teamFetch<Omit<Detail, "members">>(team.id, path, { signal });
      // Only people who manage the room are shown who else is in it.
      const { members } = detail.canManage
        ? await teamFetch<{ members: TeamMember[] }>(team.id, "/members", { signal })
        : { members: [] };
      return { ...detail, members };
    },
    [team.id, path],
  );
  const { data, error: loadError, reload } = useLoad(load);
  const { busy, error, run } = useAction();
  const [said, setSaid] = useState("");
  const [title, setTitle] = useState(room.title);
  const [links, setLinks] = useState<{ view: string; edit?: string } | null>(null);

  if (!data) {
    return (
      <div className="vt-team-panel">
        {loadError ? <ErrorLine>{loadError}</ErrorLine> : <p role="status">Loading the room…</p>}
      </div>
    );
  }
  if (!data.canManage) {
    return (
      <p className="vt-team-panel">
        {ACCESS_WORDS[data.room.access]}. Only an admin or {room.addedByName}, who added this room, can
        change who opens it.
      </p>
    );
  }

  const change = (body: object, done: string) =>
    run(async () => {
      await teamFetch(team.id, path, { method: "PATCH", body });
      setSaid(done);
      reload();
      onChanged();
    });
  const linkUrl = (token: { view?: string; edit?: string }) =>
    buildRoomUrl(room.id, {
      origin: `${window.location.origin}/`,
      viewToken: token.view,
      editSecret: token.edit,
    });

  const everyone = data.room.defaultAccess;
  const people = data.members.map((member) => {
    const grant = data.grants.find((g) => g.memberId === member.id)?.access ?? null;
    return { member, grant, access: roomAccessFor(member.role, everyone, grant) };
  });
  const inside = people.filter((p) => p.access !== "none");
  const addable = people.filter((p) => p.grant === null && p.access !== "edit");
  const why = (p: (typeof people)[number]) =>
    p.member.role === "owner" || p.member.role === "admin"
      ? `${ROLE_WORDS[p.member.role]}s can open every room`
      : p.grant && p.access !== (p.member.role === "member" ? everyone : "none")
        ? "Shared by name"
        : "Open to every member";

  return (
    <div className="vt-team-panel" role="group" aria-label={`Details of ${room.title}`}>
      <StatusLine>{said}</StatusLine>
      <ErrorLine>{error ?? loadError}</ErrorLine>

      <form
        className="vt-team-inline"
        onSubmit={(e) => {
          e.preventDefault();
          void change({ title }, "Title saved.");
        }}
      >
        <Field label="Title">
          <input
            required
            maxLength={120}
            className="vt-team-input"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
          />
        </Field>
        <button type="submit" className="vt-team-btn" disabled={busy || title.trim() === data.room.title}>
          Save title
        </button>
      </form>

      <div className="vt-team-fields">
        <Field label="Members of the team" hint={DEFAULT_EFFECTS[everyone]}>
          <select
            className="vt-team-input"
            disabled={busy}
            value={everyone}
            onChange={(e) => void change({ defaultAccess: e.target.value }, "Access saved.")}
          >
            <option value="edit">Can edit</option>
            <option value="view">Can view</option>
            <option value="none">Only named people</option>
          </select>
        </Field>
        <Field
          label="People with a link"
          hint={
            team.settings.maxLinkPolicy === "edit"
              ? LINK_EFFECTS[data.room.linkPolicy]
              : `${LINK_EFFECTS[data.room.linkPolicy]} The team’s settings don’t allow links to open more than this list shows.`
          }
        >
          <select
            className="vt-team-input"
            disabled={busy}
            value={data.room.linkPolicy}
            onChange={(e) => {
              setLinks(null);
              void change({ linkPolicy: e.target.value }, "Link rule saved.");
            }}
          >
            {LINK_POLICIES.filter(
              (p) => p === data.room.linkPolicy || !linksWider(p, team.settings.maxLinkPolicy),
            ).map((p) => (
              <option key={p} value={p}>
                {LINK_WORDS[p]}
              </option>
            ))}
          </select>
        </Field>
      </div>

      {data.room.linkPolicy !== "off" ? (
        <div className="vt-team-stack">
          {links ? (
            <>
              <CopyOnce label="View link" value={linkUrl({ view: links.view })} />
              {links.edit ? <CopyOnce label="Edit link" value={linkUrl({ edit: links.edit })} /> : null}
            </>
          ) : (
            <span>
              <ConfirmButton
                outlined
                question="Make new links? Every link shared before stops, and people inside through one are disconnected."
                confirm="Make new links"
                onConfirm={() =>
                  void run(async () => {
                    setLinks(await teamFetch(team.id, `${path}/links`, { method: "POST" }));
                    setSaid("New links are ready. The old ones have stopped.");
                  })
                }
              >
                Get new links
              </ConfirmButton>
            </span>
          )}
        </div>
      ) : null}

      <div>
        <h3>Who can open this room</h3>
        <ul className="vt-team-rows vt-access" aria-label={`Who can open ${room.title}`}>
          {inside.map((p) => (
            <li key={p.member.id} className="vt-team-row vt-people-row">
              <p>
                {p.member.name}
                {p.member.role === "guest" ? <span className="vt-team-guest"> Guest</span> : null}
                <small>{why(p)}</small>
              </p>
              <span>{ACCESS_WORDS[p.access]}</span>
              {p.grant && why(p) === "Shared by name" ? (
                <button
                  type="button"
                  className="vt-team-btn vt-team-btn--quiet"
                  disabled={busy}
                  onClick={() =>
                    void change(
                      { grant: { memberId: p.member.id, access: "none" } },
                      `Stopped sharing with ${p.member.name}.`,
                    )
                  }
                >
                  Stop sharing<span className="sr-only"> with {p.member.name}</span>
                </button>
              ) : (
                <span />
              )}
            </li>
          ))}
        </ul>
        {addable.length > 0 ? (
          <form
            className="vt-team-inline"
            onSubmit={(e) => {
              e.preventDefault();
              const form = new FormData(e.currentTarget);
              const memberId = String(form.get("member"));
              const name = people.find((p) => p.member.id === memberId)?.member.name;
              void change({ grant: { memberId, access: form.get("access") } }, `Shared with ${name}.`);
            }}
          >
            <Field label="Share with">
              <select name="member" required defaultValue="" className="vt-team-input">
                <option value="" disabled>
                  Choose a person
                </option>
                {addable.map(({ member }) => (
                  <option key={member.id} value={member.id}>
                    {member.name}
                    {member.role === "guest" ? " (guest)" : ""}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="They can">
              <select name="access" className="vt-team-input">
                <option value="edit">Edit</option>
                <option value="view">View</option>
              </select>
            </Field>
            <button type="submit" className="vt-team-btn" disabled={busy}>
              Share
            </button>
          </form>
        ) : null}
      </div>

      <div className="vt-team-actions">
        <MoveToTrash teamId={team.id} room={room} onDone={onTrashed} />
        <ConfirmButton
          outlined
          question="Take this room out? Everyone in it is disconnected, and only you get a link to it."
          confirm="Take out"
          onConfirm={() =>
            void run(async () => {
              const edit = await takeRoomOut(team.id, room);
              onRemoved(room.title, linkUrl({ edit }));
            })
          }
        >
          Take out of the team
        </ConfirmButton>
      </div>
    </div>
  );
}
