"use client";

import { useCallback, useState } from "react";
import { teamFetch } from "@/lib/team/client";
import { TOKEN_SCOPES, type ApiToken } from "@/lib/team/connect";
import { TOKEN_DAYS, type TeamInfo } from "@/lib/team/contract";
import { Block, ConfirmButton, CopyOnce, ErrorLine, Field, useLoad, when } from "../ui";
import { useAct } from "./act";
import { Checks } from "./Checks";

const LIFE: Record<number, string> = { 7: "7 days", 30: "30 days", 90: "90 days", 365: "1 year" };
const day = (time: number) => new Date(time).toLocaleDateString(undefined, { dateStyle: "medium" });
const labelOf = (id: string) => TOKEN_SCOPES.find((s) => s.id === id)?.label ?? id;

export function Tokens({ team, reload }: { team: TeamInfo; reload: () => void }) {
  const load = useCallback(
    (signal: AbortSignal) => teamFetch<{ tokens: ApiToken[] }>(team.id, "/tokens", { signal }),
    [team.id],
  );
  const list = useLoad(load);
  const [adding, setAdding] = useState(false);
  const [made, setMade] = useState<string | null>(null);
  const { busy, error, act } = useAct();
  const now = useNow();

  return (
    <Block
      title="API tokens"
      intro="A token lets a script use this team without your sign-in. It can do what you choose here and never more than the person who made it can do at that moment. It stops when they leave the team."
    >
      <ErrorLine>{error ?? list.error}</ErrorLine>
      {made ? (
        <div className="vt-conn-new" role="status">
          <CopyOnce
            label="Your new token"
            value={made}
            note="Copy it now. It is shown only this once. Anyone who has it can use it, so keep it out of notes, chats and code."
          />
          <button type="button" className="vt-team-btn" onClick={() => setMade(null)}>
            I have copied it
          </button>
        </div>
      ) : adding ? (
        <NewToken
          team={team}
          busy={busy}
          onCancel={() => setAdding(false)}
          onMake={(body) =>
            act(async () => {
              const { token } = await teamFetch<{ token: string }>(team.id, "/tokens", { method: "POST", body });
              setMade(token);
              setAdding(false);
              list.reload();
            })
          }
        />
      ) : (
        <button type="button" className="vt-team-btn" onClick={() => setAdding(true)}>
          New token
        </button>
      )}
      {list.data?.tokens.length === 0 ? <p className="vt-team-note">No tokens yet.</p> : null}
      <ul className="vt-conn-list">
        {list.data?.tokens.map((t) => (
          <li key={t.id}>
            <div>
              <strong>{t.name}</strong>
              <p>{t.scopes.map(labelOf).join(", ")}</p>
              <p>
                Made by {t.madeBy}.{" "}
                {t.lastUsedAt === null ? "Never used." : `Last used ${when(t.lastUsedAt)}.`}{" "}
                {t.expiresAt > now ? `Ends ${day(t.expiresAt)}.` : `Ended ${day(t.expiresAt)}.`}
              </p>
            </div>
            <ConfirmButton
              question="Scripts using it stop at once."
              confirm={`Revoke ${t.name}`}
              onConfirm={() =>
                void act(async () => {
                  await teamFetch(team.id, `/tokens/${t.id}`, { method: "DELETE" });
                  list.reload();
                })
              }
            >
              Revoke
            </ConfirmButton>
          </li>
        ))}
      </ul>
      <Field label="Longest life for new tokens" hint="Tokens that exist already keep their end date.">
        <select
          className="vt-team-input vt-conn-short"
          value={team.settings.tokenMaxDays}
          disabled={busy}
          onChange={(e) =>
            void act(async () => {
              const settings = { tokenMaxDays: Number(e.target.value) };
              await teamFetch(team.id, "", { method: "PATCH", body: { settings } });
              reload();
            })
          }
        >
          {TOKEN_DAYS.map((d) => (
            <option key={d} value={d}>
              {LIFE[d]}
            </option>
          ))}
        </select>
      </Field>
    </Block>
  );
}

function useNow(): number {
  return useState(() => Date.now())[0];
}

function NewToken({
  team,
  busy,
  onMake,
  onCancel,
}: {
  team: TeamInfo;
  busy: boolean;
  onMake: (body: { name: string; scopes: string[]; days: number }) => void;
  onCancel: () => void;
}) {
  const choices = TOKEN_DAYS.filter((d) => d <= team.settings.tokenMaxDays);
  const [name, setName] = useState("");
  const [scopes, setScopes] = useState<string[]>(["room.list"]);
  const [days, setDays] = useState<number>(Math.min(90, choices.at(-1)!));
  return (
    <form
      className="vt-conn-new"
      onSubmit={(e) => {
        e.preventDefault();
        onMake({ name, scopes, days });
      }}
    >
      <Field label="Name" hint="What it is for, such as Nightly backup.">
        <input
          autoFocus
          required
          maxLength={60}
          className="vt-team-input"
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
      </Field>
      <Checks legend="It can" options={TOKEN_SCOPES} value={scopes} onChange={setScopes} />
      {scopes.includes("room.read") ? (
        <p className="vt-team-note">
          As an {team.me.role} you can open every room in this team, so this token can read every note.
        </p>
      ) : null}
      <Field label="Ends after">
        <select
          className="vt-team-input vt-conn-short"
          value={days}
          onChange={(e) => setDays(Number(e.target.value))}
        >
          {choices.map((d) => (
            <option key={d} value={d}>
              {LIFE[d]}
            </option>
          ))}
        </select>
      </Field>
      <div className="vt-team-actions">
        <button
          type="submit"
          className="vt-team-btn vt-team-btn--solid"
          disabled={busy || !name.trim() || scopes.length === 0}
        >
          Make token
        </button>
        <button type="button" className="vt-team-btn vt-team-btn--quiet" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}
