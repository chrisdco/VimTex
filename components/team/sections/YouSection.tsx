"use client";

import { browserSupportsWebAuthn } from "@simplewebauthn/browser";
import { useCallback, useEffect, useState } from "react";
import { teamFetch } from "@/lib/team/client";
import type { TeamSession } from "@/lib/team/contract";
import type { MySignIn } from "@/lib/team/signin";
import { addPasskey, goToSso } from "@/lib/team/signin-client";
import type { SectionProps } from "../sections";
import { useSsoResult, useStep } from "../signin-parts";
import { Block, ConfirmButton, CopyOnce, ErrorLine, Field, SectionHead, useLoad, when } from "../ui";
import "@/app/team/signin.css";

type Data = { mine: MySignIn; sessions: TeamSession[] };
type PartProps = SectionProps & { data: Data; refresh: () => void };

export default function YouSection(props: SectionProps) {
  const { id } = props.team;
  const load = useCallback(
    async (signal: AbortSignal): Promise<Data> => {
      const [mine, { sessions }] = await Promise.all([
        teamFetch<MySignIn>(id, "/sign-in/mine", { signal }),
        teamFetch<{ sessions: TeamSession[] }>(id, "/sessions", { signal }),
      ]);
      return { mine, sessions };
    },
    [id],
  );
  const { data, error, reload: refresh } = useLoad(load);
  const parts = data ? { ...props, data, refresh } : null;
  return (
    <>
      <SectionHead
        title="Your sign-in"
        intro="There is no password and no email here, so a lost device can lock you out. Keep two ways to get back in."
      />
      <ErrorLine>{error}</ErrorLine>
      {parts ? (
        <>
          <WaysIn {...parts} />
          <YourName {...parts} />
          <Passkeys {...parts} />
          <RecoveryCodes {...parts} />
          <TeamAccount {...parts} />
          <Devices {...parts} />
        </>
      ) : error ? null : (
        <p role="status">Loading…</p>
      )}
    </>
  );
}

/** One sentence about what happens if this browser is lost. A nudge, never a wall. */
function WaysIn({ team, data }: PartProps) {
  const ways = data.mine.passkeys.length + (data.mine.codesLeft > 0 ? 1 : 0);
  if (ways >= 2) return null;
  const owner = team.me.role === "owner";
  return (
    <p className="vt-signin-nudge">
      {ways === 1
        ? "You have one way back in. Add a second one, in case you lose it."
        : "If this browser forgets you, you can’t get back in by yourself."}
      {owner ? " You are an owner, so do this before you invite others." : null}
    </p>
  );
}

function YourName({ team, reload }: PartProps) {
  const [name, setName] = useState(team.me.name);
  const { busy, error, run } = useStep();
  const save = () =>
    run(async () => {
      await teamFetch(team.id, `/members/${team.me.id}`, { method: "PATCH", body: { name } });
      reload();
    });
  return (
    <Block title="Your name">
      <form
        className="vt-signin-line"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <Field label="Name" hint="Teammates see this in rooms and in the activity log.">
          <input
            required
            maxLength={60}
            autoComplete="name"
            className="vt-team-input"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </Field>
        <button type="submit" className="vt-team-btn" disabled={busy || name.trim() === team.me.name}>
          Save name
        </button>
      </form>
      <ErrorLine>{error}</ErrorLine>
    </Block>
  );
}

function Passkeys({ team, data, refresh }: PartProps) {
  const [name, setName] = useState("");
  const [works, setWorks] = useState(true);
  const { busy, error, run } = useStep();
  useEffect(() => setWorks(browserSupportsWebAuthn()), []);
  return (
    <Block
      title="Passkeys"
      intro="Your device keeps the passkey and unlocks it with your fingerprint, face or PIN. We never see any of these."
    >
      {data.mine.passkeys.length > 0 ? (
        <ul className="vt-signin-rows" aria-label="Passkeys">
          {data.mine.passkeys.map((p) => (
            <li key={p.id}>
              <p>
                {p.name}
                <small>
                  Added {when(p.createdAt)}. {p.lastUsedAt ? `Last used ${when(p.lastUsedAt)}.` : "Not used yet."}
                </small>
              </p>
              <ConfirmButton
                question={`Remove ${p.name}? It will no longer sign you in here.`}
                confirm="Remove passkey"
                onConfirm={() =>
                  void run(async () => {
                    await teamFetch(team.id, `/passkeys/${p.id}`, { method: "DELETE" });
                    refresh();
                  })
                }
              >
                Remove<span className="sr-only"> {p.name}</span>
              </ConfirmButton>
            </li>
          ))}
        </ul>
      ) : null}
      {works ? (
        <form
          className="vt-signin-line"
          onSubmit={(e) => {
            e.preventDefault();
            void run(async () => {
              await addPasskey(team.id, name);
              setName("");
              refresh();
            });
          }}
        >
          <Field label="Name for a new passkey" hint="So you can tell them apart later.">
            <input
              required
              maxLength={60}
              placeholder="Work laptop"
              className="vt-team-input"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </Field>
          <button type="submit" className="vt-team-btn" disabled={busy}>
            {busy ? "Waiting for your device…" : "Add a passkey"}
          </button>
        </form>
      ) : (
        <p className="vt-team-note">This browser can’t use passkeys at this address. Recovery codes work everywhere.</p>
      )}
      <ErrorLine>{error}</ErrorLine>
    </Block>
  );
}

function RecoveryCodes({ team, data, refresh }: PartProps) {
  const [codes, setCodes] = useState<string[] | null>(null);
  const [copied, setCopied] = useState(false);
  const { busy, error, run } = useStep();
  const left = data.mine.codesLeft;
  const make = () =>
    run(async () => {
      setCopied(false);
      setCodes((await teamFetch<{ codes: string[] }>(team.id, "/recovery-codes", { method: "POST" })).codes);
      refresh();
    });
  const text = codes ? `VimTex recovery codes for ${team.name}\nEach works once.\n\n${codes.join("\n")}\n` : "";
  return (
    <Block
      title="Recovery codes"
      intro="For when you have no device left that knows you. Each code signs you in once, and signs out all your other devices."
    >
      {codes ? (
        <div className="vt-signin-codes">
          <p>
            <strong>Save these now. They are not shown again.</strong> Keep them where you keep passwords, or print them.
          </p>
          <ol className="vt-team-mono" aria-label="Recovery codes">
            {codes.map((c) => (
              <li key={c}>{c}</li>
            ))}
          </ol>
          <div className="vt-team-actions">
            <button
              type="button"
              className="vt-team-btn"
              onClick={() =>
                void navigator.clipboard?.writeText(text).then(
                  () => setCopied(true),
                  () => setCopied(false),
                )
              }
            >
              {copied ? "Copied" : "Copy all"}
            </button>
            <a
              className="vt-team-btn"
              download="vimtex-recovery-codes.txt"
              href={`data:text/plain;charset=utf-8,${encodeURIComponent(text)}`}
            >
              Save as a file
            </a>
            <button type="button" className="vt-team-btn vt-team-btn--quiet" onClick={() => setCodes(null)}>
              I have saved them
            </button>
          </div>
        </div>
      ) : left > 0 ? (
        <div className="vt-signin-rows">
          <div>
            <p>{left} of 10 codes left</p>
            <ConfirmButton question="Make 10 new codes? The old ones stop working." confirm="Make new codes" onConfirm={() => void make()}>
              Make new codes
            </ConfirmButton>
          </div>
        </div>
      ) : (
        <button type="button" className="vt-team-btn vt-signin-first" disabled={busy} onClick={() => void make()}>
          Make 10 recovery codes
        </button>
      )}
      <ErrorLine>{error}</ErrorLine>
    </Block>
  );
}

/** Only when the team has connected its own sign-in service. */
function TeamAccount({ team, data, refresh }: PartProps) {
  const { sso } = data.mine;
  const result = useSsoResult();
  const { busy, error, run } = useStep();
  if (!sso) return null;
  return (
    <Block
      title={sso.name}
      intro={
        sso.linked
          ? `Your ${sso.name} account signs you in to this team.${sso.required ? " This team requires it, so it stays linked." : ""}`
          : `Link your ${sso.name} account to use it here. It is matched by its account number, not by your name or email.`
      }
    >
      <div className={sso.linked && sso.required ? undefined : "vt-signin-first"}>
        {!sso.linked ? (
          <button
            type="button"
            className="vt-team-btn"
            disabled={busy}
            onClick={() => void run(() => goToSso(team.id, { link: true, back: "you" }))}
          >
            Link your account
          </button>
        ) : !sso.required ? (
          <ConfirmButton
            question={`Unlink your ${sso.name} account?`}
            confirm="Unlink"
            onConfirm={() =>
              void run(async () => {
                await teamFetch(team.id, "/sso/account", { method: "DELETE" });
                refresh();
              })
            }
          >
            Unlink your account
          </ConfirmButton>
        ) : null}
      </div>
      <ErrorLine>{error ?? result.problem}</ErrorLine>
    </Block>
  );
}

function Devices({ team, reload, data, refresh }: PartProps) {
  const [link, setLink] = useState<string | null>(null);
  const { busy, error, run } = useStep();
  const others = data.sessions.filter((s) => !s.current).length;
  const stranded = data.mine.passkeys.length + data.mine.codesLeft === 0 && !data.mine.sso?.linked;
  const signOut = (path: string) =>
    void run(async () => {
      await teamFetch(team.id, path, { method: "DELETE" });
      refresh();
    });
  return (
    <Block
      title="Signed-in devices"
      intro="Signing out a device also closes the team rooms open on it. A sign-in lasts 30 days, or one day if you used your team’s own sign-in service."
    >
      <ul className="vt-signin-rows" aria-label="Signed-in devices">
        {data.sessions.map((s) => (
          <li key={s.id}>
            <p>
              {s.device}
              {s.current ? " (this one)" : null}
              <small>
                Signed in {when(s.createdAt)}. Last used {when(s.lastSeenAt)}.
              </small>
            </p>
            {s.current ? (
              <ConfirmButton
                question={
                  stranded
                    ? "Sign out here? You have no passkey or codes, so someone in the team would have to let you back in."
                    : "Sign out of this team on this browser?"
                }
                confirm="Sign out"
                onConfirm={() =>
                  void run(async () => {
                    await teamFetch(team.id, "/sessions/current", { method: "DELETE" });
                    reload();
                  })
                }
              >
                Sign out
              </ConfirmButton>
            ) : (
              <button
                type="button"
                className="vt-team-btn vt-team-btn--quiet"
                disabled={busy}
                onClick={() => signOut(`/sessions/${s.id}`)}
              >
                Sign out<span className="sr-only"> {s.device}</span>
              </button>
            )}
          </li>
        ))}
      </ul>
      {link ? (
        <CopyOnce
          label="Sign-in link for your other device"
          value={link}
          note="Works once, for 15 minutes. Whoever opens it is signed in as you, so send it only to yourself."
        />
      ) : null}
      <div className="vt-team-actions">
        <button
          type="button"
          className="vt-team-btn"
          disabled={busy}
          onClick={() =>
            void run(async () => {
              const { token } = await teamFetch<{ token: string }>(team.id, "/sign-in-links", { method: "POST", body: {} });
              setLink(`${window.location.origin}/sign-in#${new URLSearchParams({ t: team.id, k: token })}`);
            })
          }
        >
          Sign in on another device
        </button>
        {others > 0 ? (
          <ConfirmButton
            question={`Sign out ${others === 1 ? "your other device" : `your ${others} other devices`}?`}
            confirm="Sign out others"
            onConfirm={() => signOut(`/members/${team.me.id}/sessions`)}
          >
            Sign out all other devices
          </ConfirmButton>
        ) : null}
      </div>
      <ErrorLine>{error}</ErrorLine>
    </Block>
  );
}
