"use client";

import { useCallback, useState, type ReactNode } from "react";
import { EmbedPanel } from "@/components/connect/EmbedPanel";
import { useWorkspace } from "@/components/workspace/WorkspaceContext";
import { roomHref } from "@/lib/collab";
import { deriveDocumentTitle } from "@/lib/document-title";
import {
  buildRoomUrl,
  clearEditSecret,
  ensureRoomCapabilities,
  resolveEditSecret,
} from "@/lib/room-auth";
import { loadRoomAccess } from "@/lib/room-access";
import { updateRoomEntry } from "@/lib/room-library-storage";
import { noteMacrosOffer, writeTeamMacros } from "@/lib/team/note-macros";
import { savedTeams, teamFetch } from "@/lib/team/client";
import type { LinkPolicy, TeamInfo, TeamRoom } from "@/lib/team/contract";
import { can } from "@/lib/team/policy";
import {
  LINK_RULES,
  linkRuleAllowed,
  whatMoveChanges,
  whoCanOpen,
} from "@/lib/team/room-words";
import { notify } from "@/lib/toasts";
import { useLoad } from "./ui";

/** The team parts of the Share panel: moving a room in, and sharing one that is in. */

const SOLID =
  "inline-flex min-h-10 items-center justify-center rounded-full bg-ink px-4 text-sm font-medium text-[color:var(--on-primary)] disabled:opacity-45";
const SOFT =
  "inline-flex min-h-10 items-center justify-center rounded-full bg-ink/[0.06] px-4 text-sm font-medium text-ink hover:bg-ink/[0.1] disabled:opacity-45";
const INPUT =
  "w-full rounded-2xl border border-ink/[0.08] bg-ink/[0.04] px-3.5 py-2.5 text-sm text-ink outline-none focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-focus";

const message = (err: unknown, otherwise: string) =>
  err instanceof Error ? err.message : otherwise;

export function hasTeams(): boolean {
  return savedTeams().length > 0;
}

function Panel({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  return (
    <div className="-m-5 max-h-[calc(100dvh-8.5rem)] overflow-y-auto p-5 text-sm leading-relaxed">
      <div className="mb-3 flex items-center justify-between gap-3">
        <h2 className="text-base font-semibold tracking-tight text-ink">{title}</h2>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close"
          className="inline-flex h-7 w-7 items-center justify-center rounded-full text-mute hover:bg-ink/[0.06]"
        >
          ×
        </button>
      </div>
      {children}
    </div>
  );
}

function Problem({ children }: { children: ReactNode }) {
  return children ? (
    <p role="alert" className="mb-3 text-[color:var(--error)]">
      {children}
    </p>
  ) : null;
}

function LinkRule({
  value,
  most,
  teamName,
  disabled,
  onChange,
}: {
  value: LinkPolicy;
  most: LinkPolicy;
  teamName: string;
  disabled: boolean;
  onChange: (rule: LinkPolicy) => void;
}) {
  return (
    <fieldset className="mb-4" disabled={disabled}>
      <legend className="mb-1 font-medium text-ink">People outside the team</legend>
      {LINK_RULES.map((rule) => {
        const allowed = linkRuleAllowed(rule.value, most);
        return (
          <label
            key={rule.value}
            className={`flex min-h-11 items-start gap-2.5 py-1.5 ${allowed ? "" : "opacity-60"}`}
          >
            <input
              type="radio"
              name="link-rule"
              className="mt-1"
              checked={value === rule.value}
              disabled={!allowed}
              onChange={() => onChange(rule.value)}
            />
            <span>
              <span className="block text-ink">{rule.label}</span>
              <span className="block text-xs text-mute">
                {allowed ? rule.means : `${teamName} does not allow this.`}
              </span>
            </span>
          </label>
        );
      })}
    </fieldset>
  );
}

/** Only when the note uses macros that people with a link don't have. */
function WriteMacros({ onDone }: { onDone: () => void }) {
  const offer = noteMacrosOffer(useWorkspace()?.getText() ?? "");
  if (!offer) return null;
  return (
    <div className="mb-4">
      <button
        type="button"
        className={`${SOFT} mb-1.5 w-full`}
        onClick={() => {
          writeTeamMacros();
          onDone();
        }}
      >
        {offer}
      </button>
      <p className="text-xs text-mute">
        People who open a link don&rsquo;t have the team&rsquo;s macros. This puts the definitions at
        the end of the note, as comments.
      </p>
    </div>
  );
}

/** Share panel of a room that is opened through a team. */
export function TeamSharePanel({
  roomId,
  teamId,
  onClose,
}: {
  roomId: string;
  teamId: string;
  onClose: () => void;
}) {
  const { data, error, reload } = useLoad(
    useCallback(
      async (signal: AbortSignal) => {
        const [team, details] = await Promise.all([
          teamFetch<TeamInfo>(teamId, "", { signal }),
          teamFetch<{ room: TeamRoom; canManage: boolean }>(teamId, `/rooms/${roomId}`, { signal }),
        ]);
        return { team, ...details };
      },
      [teamId, roomId],
    ),
  );
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState(false);
  const [links, setLinks] = useState<{ view: string; edit?: string } | null>(null);
  const [embedding, setEmbedding] = useState(false);
  /** The rule just chosen, shown before the server has answered. */
  const [chosen, setChosen] = useState<LinkPolicy | null>(null);

  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    setProblem(null);
    try {
      await work();
    } catch (err) {
      setProblem(message(err, "That didn't work. Try again."));
    } finally {
      setBusy(false);
    }
  };

  const copy = async (text: string, done: string) => {
    try {
      await navigator.clipboard.writeText(text);
      notify.success(done);
    } catch {
      setProblem(`Copy this yourself: ${text}`);
    }
  };

  if (embedding && links) {
    return (
      <Panel title="Embed this note" onClose={onClose}>
        <EmbedPanel roomId={roomId} viewToken={links.view} onBack={() => setEmbedding(false)} />
      </Panel>
    );
  }
  if (!data) {
    return (
      <Panel title="Share room" onClose={onClose}>
        {error ? <Problem>{error}</Problem> : <p className="text-mute">Loading…</p>}
        {error ? (
          <button type="button" className={SOFT} onClick={reload}>
            Try again
          </button>
        ) : null}
      </Panel>
    );
  }

  const { team, room, canManage } = data;
  const linkPolicy = chosen ?? room.linkPolicy;
  const rule = LINK_RULES.find((r) => r.value === linkPolicy)!;
  return (
    <Panel title="Share room" onClose={onClose}>
      <p className="mb-3 text-body">{whoCanOpen(room.defaultAccess, team.name)}</p>
      <button
        type="button"
        data-autofocus
        className={`${SOLID} mb-1.5 w-full`}
        onClick={() =>
          void copy(new URL(roomHref(roomId, teamId), window.location.origin).href, "Team address copied")
        }
      >
        Copy team address
      </button>
      <p className="mb-5 text-xs text-mute">
        It works only for people who may open the room.{" "}
        <a className="underline" href={`/team/${teamId}/rooms`} target="_blank">
          Team rooms
        </a>
      </p>

      <Problem>{problem}</Problem>
      {canManage ? (
        <LinkRule
          value={linkPolicy}
          most={team.settings.maxLinkPolicy}
          teamName={team.name}
          disabled={busy}
          onChange={(next) =>
            void run(async () => {
              setChosen(next);
              await teamFetch(teamId, `/rooms/${roomId}`, {
                method: "PATCH",
                body: { linkPolicy: next },
              }).catch((err: unknown) => {
                setChosen(chosen);
                throw err;
              });
              if (next !== "edit") setLinks(null);
            })
          }
        />
      ) : (
        <p className="text-body">
          {rule.label}. {rule.means} An admin, or whoever added the room, can change this.
        </p>
      )}

      {linkPolicy !== "off" && room.access === "edit" ? <WriteMacros onDone={onClose} /> : null}
      {canManage && linkPolicy !== "off" ? (
        links ? (
          <div className="grid gap-2">
            <p className="text-mute">These are the new links. They are not shown again.</p>
            <button
              type="button"
              className={SOFT}
              onClick={() => void copy(buildRoomUrl(roomId, { viewToken: links.view }), "View-only link copied")}
            >
              Copy view-only link
            </button>
            {links.edit ? (
              <button
                type="button"
                className={SOFT}
                onClick={() => void copy(buildRoomUrl(roomId, { editSecret: links.edit }), "Edit link copied")}
              >
                Copy edit link
              </button>
            ) : null}
            <button type="button" className={SOFT} onClick={() => setEmbedding(true)}>
              Embed on a page…
            </button>
          </div>
        ) : asking ? (
          <div role="group" aria-label="Make new links">
            <p className="mb-2 text-ink">
              Every link and embed made before now stops, and people using one are disconnected.
            </p>
            <div className="flex gap-2">
              <button type="button" className={`${SOFT} flex-1`} disabled={busy} onClick={() => setAsking(false)}>
                Keep old links
              </button>
              <button
                type="button"
                autoFocus
                className={`${SOLID} flex-1`}
                disabled={busy}
                onClick={() =>
                  void run(async () => {
                    setLinks(await teamFetch(teamId, `/rooms/${roomId}/links`, { method: "POST" }));
                    setAsking(false);
                  })
                }
              >
                Make new links
              </button>
            </div>
          </div>
        ) : (
          <button type="button" className={`${SOFT} w-full`} disabled={busy} onClick={() => setAsking(true)}>
            Make new links…
          </button>
        )
      ) : null}
    </Panel>
  );
}

/** Hands a link room to a team this browser knows. */
export function MoveToTeamPanel({
  roomId,
  note,
  onBack,
  onClose,
}: {
  roomId: string;
  note: string;
  onBack: () => void;
  onClose: () => void;
}) {
  const [teams] = useState(savedTeams);
  const [teamId, setTeamId] = useState(teams[0]?.id ?? "");
  const [title, setTitle] = useState(() => deriveDocumentTitle(note));
  const [picked, setPicked] = useState<LinkPolicy | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const { data, error } = useLoad(
    useCallback((signal: AbortSignal) => teamFetch<TeamInfo>(teamId, "", { signal }), [teamId]),
  );
  // While another team loads, `data` is still the last one.
  const team = data?.id === teamId ? data : null;
  const most = team?.settings.maxLinkPolicy ?? "off";
  const wanted = picked ?? team?.settings.defaultLinkPolicy ?? "off";
  const rule = linkRuleAllowed(wanted, most) ? wanted : most;
  const mayAdd = team ? can(team.me.role, "room.add", team.settings) : false;

  const move = async () => {
    setBusy(true);
    setProblem(null);
    try {
      const { edit } = await ensureRoomCapabilities(roomId, { edit: resolveEditSecret(roomId) });
      await teamFetch(teamId, "/rooms", {
        method: "POST",
        body: { roomId, title, edit, owner: loadRoomAccess(roomId)?.owner, linkPolicy: rule },
      }).catch(async (err: unknown) => {
        // The answer to an earlier try may have been lost after it worked.
        await teamFetch(teamId, `/rooms/${roomId}`).catch(() => {
          throw err;
        });
      });
      updateRoomEntry(roomId, { team: teamId });
      if (rule !== "edit") clearEditSecret(roomId);
      // A full load, so the browser asks first if any text was not sent yet.
      window.location.assign(roomHref(roomId, teamId));
    } catch (err) {
      setProblem(message(err, "The room was not moved. Try again."));
      setBusy(false);
    }
  };

  return (
    <Panel title="Move to a team" onClose={onClose}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void move();
        }}
      >
        <label className="mb-3 block">
          <span className="mb-1 block font-medium text-ink">Team</span>
          {teams.length > 1 ? (
            <select
              className={INPUT}
              value={teamId}
              disabled={busy}
              onChange={(e) => {
                setTeamId(e.target.value);
                setPicked(null);
              }}
            >
              {teams.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          ) : (
            <input className={INPUT} readOnly value={teams[0]?.name ?? ""} />
          )}
        </label>
        {team && mayAdd ? (
          <>
            <label className="mb-4 block">
              <span className="mb-1 block font-medium text-ink">Title in the team</span>
              <input
                required
                data-autofocus
                maxLength={120}
                className={INPUT}
                value={title}
                disabled={busy}
                onChange={(e) => setTitle(e.target.value)}
              />
            </label>
            <LinkRule value={rule} most={most} teamName={team.name} disabled={busy} onChange={setPicked} />
            <div className="mb-4 border-t border-hairline pt-3" aria-live="polite">
              <h3 className="mb-1 font-medium text-ink">What changes now</h3>
              <ul className="grid list-disc gap-1 pl-4 text-body">
                <li>{whoCanOpen(team.settings.defaultRoomAccess, team.name)}</li>
                {whatMoveChanges(rule).map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
            </div>
          </>
        ) : team ? (
          <p className="mb-4 text-body">Your role in {team.name} can&apos;t add rooms. Ask an admin.</p>
        ) : error ? (
          <p className="mb-4 text-body">
            {error}{" "}
            <a className="underline" href={`/team/${teamId}`} target="_blank">
              Open the team
            </a>
          </p>
        ) : (
          <p className="mb-4 text-mute">Loading the team…</p>
        )}
        <Problem>{problem}</Problem>
        <div className="sticky -bottom-5 -mx-5 -mb-5 flex gap-2 rounded-b-3xl border-t border-hairline bg-canvas p-5">
          <button type="button" className={`${SOFT} flex-1`} disabled={busy} onClick={onBack}>
            Back
          </button>
          <button type="submit" className={`${SOLID} flex-1`} disabled={busy || !mayAdd}>
            {busy ? "Moving…" : "Move the room"}
          </button>
        </div>
      </form>
    </Panel>
  );
}
