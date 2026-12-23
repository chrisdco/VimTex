"use client";

import { useCallback, useId, useState, type ReactNode } from "react";
import { teamFetch } from "@/lib/team/client";
import { linksWider, type LinkPolicy, type TeamRoom, type TeamSettings } from "@/lib/team/contract";
import type { RoomAccess } from "@/lib/team/policy";
import "@/app/team/people.css";
import type { SectionProps } from "../sections";
import { DeleteTeam } from "./DeleteTeam";
import { SsoSettings } from "./SsoSettings";
import { Ask, Block, ErrorLine, SectionHead, StatusLine, useAction, useLoad } from "../ui";

const yesNo = { yes: "Yes", no: "No" };
const LINKS: Record<LinkPolicy, string> = { off: "Off", view: "View only", edit: "View and edit" };

export default function SettingsSection({ team, reload }: SectionProps) {
  const { settings } = team;
  const patch = async (body: { name?: string; settings?: Partial<TeamSettings> }) => {
    await teamFetch(team.id, "", { method: "PATCH", body });
    reload();
  };
  const set = (change: Partial<TeamSettings>) => patch({ settings: change });

  return (
    <>
      <SectionHead title="Settings" intro="Each change is saved at once and written in the activity log." />
      <Block title="Team">
        <NameSetting name={team.name} save={(name) => patch({ name })} />
      </Block>
      <Block title="What members can do">
        <Choice
          label="Members can invite people"
          effect={
            settings.membersCanInvite
              ? "Members can make invite links for members and guests."
              : "Only owners and admins can invite. Invite links already made keep working."
          }
          value={settings.membersCanInvite ? "yes" : "no"}
          options={yesNo}
          save={(value) => set({ membersCanInvite: value === "yes" })}
        />
        <Choice
          label="Members can add rooms"
          effect={
            settings.membersCanAddRooms
              ? "Members can make team rooms and bring in their own. They manage the rooms they add."
              : "Only owners and admins can add rooms. Rooms members added before stay."
          }
          value={settings.membersCanAddRooms ? "yes" : "no"}
          options={yesNo}
          save={(value) => set({ membersCanAddRooms: value === "yes" })}
        />
        <Choice<RoomAccess>
          label="In a newly added room, members"
          effect={
            settings.defaultRoomAccess === "none"
              ? "New rooms open only for people shared with by name, and for owners and admins."
              : `Every member can ${settings.defaultRoomAccess} new rooms. Each room can be changed later, and rooms already here stay as they are.`
          }
          value={settings.defaultRoomAccess}
          options={{ edit: "Can edit", view: "Can view", none: "Have no access" }}
          save={(value) => set({ defaultRoomAccess: value })}
        />
      </Block>
      <Block title="Links" intro="A link opens a room for anyone who has it, without joining the team.">
        <LinkCeiling team={team} save={(value) => set({ maxLinkPolicy: value })} />
        <Choice<LinkPolicy>
          label="Links of a newly added room"
          effect="What a room starts with. The person adding it can choose something else within the rule above."
          value={settings.defaultLinkPolicy}
          options={allowed(settings.maxLinkPolicy)}
          save={(value) => set({ defaultLinkPolicy: value })}
        />
      </Block>
      <SsoSettings team={team} />
      <DeleteTeam team={team} reload={reload} />
    </>
  );
}

function allowed(most: LinkPolicy): Partial<Record<LinkPolicy, string>> {
  return Object.fromEntries(Object.entries(LINKS).filter(([p]) => !linksWider(p as LinkPolicy, most)));
}

/** One setting: its name and effect on the left, the control on the right. */
function Setting({
  id,
  label,
  effect,
  saved,
  error,
  children,
}: {
  id: string;
  label: string;
  effect: ReactNode;
  saved: boolean;
  error: string | null;
  children: ReactNode;
}) {
  return (
    <div className="vt-setting">
      <div>
        <label htmlFor={id}>{label}</label>
        <p id={`${id}-effect`}>{effect}</p>
        <ErrorLine>{error}</ErrorLine>
      </div>
      <div className="vt-setting-control">
        {children}
        <StatusLine>{saved ? "Saved" : ""}</StatusLine>
      </div>
    </div>
  );
}

function Choice<T extends string>({
  label,
  effect,
  value,
  options,
  save,
}: {
  label: string;
  effect: ReactNode;
  value: T;
  options: Partial<Record<T, string>>;
  save: (value: T) => Promise<unknown>;
}) {
  const id = useId();
  const { busy, error, run } = useAction();
  const [saved, setSaved] = useState(false);
  // Shows the choice until the team has been read again, or the change failed.
  const [chosen, setChosen] = useState<{ from: T; to: T } | null>(null);
  return (
    <Setting id={id} label={label} effect={effect} saved={saved} error={error}>
      <select
        id={id}
        aria-describedby={`${id}-effect`}
        className="vt-team-input"
        disabled={busy}
        value={chosen?.from === value ? chosen.to : value}
        onChange={(e) => {
          const to = e.target.value as T;
          setSaved(false);
          setChosen({ from: value, to });
          void run(() => save(to)).then((ok) => {
            setSaved(ok);
            if (!ok) setChosen(null);
          });
        }}
      >
        {(Object.entries(options) as [T, string][]).map(([key, words]) => (
          <option key={key} value={key}>
            {words}
          </option>
        ))}
      </select>
    </Setting>
  );
}

function NameSetting({ name, save }: { name: string; save: (name: string) => Promise<unknown> }) {
  const id = useId();
  const { busy, error, run } = useAction();
  const [draft, setDraft] = useState(name);
  const [saved, setSaved] = useState(false);
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void run(() => save(draft.trim())).then(setSaved);
      }}
    >
      <Setting
        id={id}
        label="Team name"
        effect="Shown to everyone in the team, and to people you invite."
        saved={saved}
        error={error}
      >
        <input
          id={id}
          required
          maxLength={60}
          aria-describedby={`${id}-effect`}
          className="vt-team-input"
          value={draft}
          onChange={(e) => {
            setDraft(e.target.value);
            setSaved(false);
          }}
        />
        <button type="submit" className="vt-team-btn" disabled={busy || draft.trim() === name || !draft.trim()}>
          Save name
        </button>
      </Setting>
    </form>
  );
}

/** The most any room link may allow. Narrowing it changes rooms, so it says which, and asks. */
function LinkCeiling({
  team,
  save,
}: {
  team: SectionProps["team"];
  save: (value: LinkPolicy) => Promise<unknown>;
}) {
  const id = useId();
  const load = useCallback(
    (signal: AbortSignal) => teamFetch<{ rooms: TeamRoom[] }>(team.id, "/rooms", { signal }),
    [team.id],
  );
  const { data, error: loadError, reload } = useLoad(load);
  const { busy, error, run } = useAction();
  const [wanted, setWanted] = useState<LinkPolicy | null>(null);
  const [saved, setSaved] = useState(false);
  const most = team.settings.maxLinkPolicy;
  const wider = wanted ? (data?.rooms ?? []).filter((r) => linksWider(r.linkPolicy, wanted)) : [];

  const commit = (to: LinkPolicy) =>
    void run(() => save(to)).then((ok) => {
      setWanted(null);
      setSaved(ok);
      reload();
    });
  return (
    <>
      <Setting
        id={id}
        label="The most a room link may allow"
        effect={
          most === "off"
            ? "No room can be opened by link. Only people in the team get in, and embeds stop."
            : most === "view"
              ? "Rooms can have view links. Nobody can edit without being in the team."
              : "Whoever manages a room may turn on view links or edit links for it."
        }
        saved={saved}
        error={error ?? loadError}
      >
        <select
          id={id}
          aria-describedby={`${id}-effect`}
          className="vt-team-input"
          disabled={busy || !data}
          value={wanted ?? most}
          onChange={(e) => {
            const to = e.target.value as LinkPolicy;
            setSaved(false);
            if (linksWider(most, to)) setWanted(to);
            else if (to === most) setWanted(null);
            else commit(to);
          }}
        >
          {(Object.entries(LINKS) as [LinkPolicy, string][]).map(([key, words]) => (
            <option key={key} value={key}>
              {words}
            </option>
          ))}
        </select>
      </Setting>
      {wanted ? (
        <p className="vt-setting-ask">
          <Ask
            question={
              wider.length === 0
                ? "No room has links that allow more than this. Change the rule?"
                : `${wider.length} room${wider.length === 1 ? " has links that allow" : "s have links that allow"} more: ${listed(wider.map((r) => r.title))}. Those links stop, and people inside through one are disconnected. Change the rule?`
            }
            confirm="Change the rule"
            onConfirm={() => commit(wanted)}
            onCancel={() => setWanted(null)}
          />
        </p>
      ) : null}
    </>
  );
}

function listed(titles: string[]): string {
  const first = titles.slice(0, 3).join(", ");
  return titles.length > 3 ? `${first} and ${titles.length - 3} more` : first;
}
