"use client";

import { browserSupportsWebAuthn } from "@simplewebauthn/browser";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { teamFetch } from "@/lib/team/client";
import type { SignInOptions } from "@/lib/team/signin";
import { goToSso, signInWithPasskey } from "@/lib/team/signin-client";
import { useSsoResult, useStep } from "./signin-parts";
import { ErrorLine, Field, useLoad } from "./ui";
import "@/app/team/signin.css";

/** Shown at a team's address when this browser is not signed in to it. */
export function SignIn({ teamId, onSignedIn }: { teamId: string; onSignedIn: () => void }) {
  const load = useCallback(
    (signal: AbortSignal) => teamFetch<SignInOptions>(teamId, "/sign-in", { signal }),
    [teamId],
  );
  const { data, error: loadError, reload } = useLoad(load);
  const result = useSsoResult();
  const { busy, error, run } = useStep();
  const [passkeys, setPasskeys] = useState(true);
  const [askCode, setAskCode] = useState(false);
  const [code, setCode] = useState("");
  const [notMe, setNotMe] = useState(false);
  useEffect(() => setPasskeys(browserSupportsWebAuthn()), []);

  if (!data) return loadError ? <ErrorLine>{loadError}</ErrorLine> : <p role="status">Loading…</p>;
  const { team, sso } = data;
  const problem = <ErrorLine>{error ?? result.problem}</ErrorLine>;

  if (data.held && sso && !notMe) {
    return (
      <section className="vt-signin">
        <h1>One more step, {data.held.name}</h1>
        <p className="vt-team-note">
          {data.held.linked
            ? `${team} asks everyone to sign in with ${sso.name} once a day.`
            : `${team} now uses ${sso.name}. Sign in there once, and that account is linked to you in this team.`}
        </p>
        {problem}
        <button
          type="button"
          disabled={busy}
          className="vt-team-btn vt-team-btn--solid"
          onClick={() => void run(() => goToSso(teamId, { link: true }))}
        >
          Continue with {sso.name}
        </button>
        <button type="button" className="vt-team-btn vt-team-btn--quiet" onClick={() => setNotMe(true)}>
          I’m not {data.held.name}
        </button>
      </section>
    );
  }

  const enter = (how: () => Promise<unknown>) =>
    run(async () => {
      await how();
      setNotMe(false);
      // Either the team opens now, or its own sign-in still has to be done.
      reload();
      onSignedIn();
    });

  return (
    <section className="vt-signin">
      <h1>Sign in to {team}</h1>
      {sso?.required ? (
        <p className="vt-team-note">
          This team uses {sso.name}. Owners can also get in with a passkey or a recovery code.
        </p>
      ) : null}
      {problem}
      {sso ? (
        <button
          type="button"
          disabled={busy}
          className="vt-team-btn vt-team-btn--solid"
          onClick={() => void run(() => goToSso(teamId))}
        >
          Continue with {sso.name}
        </button>
      ) : null}
      {passkeys ? (
        <button
          type="button"
          disabled={busy}
          className={sso ? "vt-team-btn" : "vt-team-btn vt-team-btn--solid"}
          onClick={() => void enter(() => signInWithPasskey(teamId))}
        >
          Use a passkey
        </button>
      ) : (
        <p className="vt-team-note">This browser can’t use passkeys at this address.</p>
      )}
      {askCode ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void enter(() => teamFetch(teamId, "/sign-in/recovery", { method: "POST", body: { code } }));
          }}
        >
          <Field label="Recovery code" hint="Each code works once. Using one signs you out everywhere else.">
            <input
              required
              autoFocus
              autoComplete="one-time-code"
              autoCapitalize="none"
              spellCheck={false}
              placeholder="xxxx-xxxx-xxxx-xxxx"
              className="vt-team-input vt-team-mono"
              value={code}
              onChange={(e) => setCode(e.target.value)}
            />
          </Field>
          <button type="submit" disabled={busy} className="vt-team-btn">
            Sign in with this code
          </button>
        </form>
      ) : (
        <button type="button" className="vt-team-btn" onClick={() => setAskCode(true)}>
          Use a recovery code
        </button>
      )}
      <p className="vt-team-note">
        None of these? Ask an owner or admin of the team for a sign-in link. New here? Ask for an invite.
      </p>
      <Link href="/team" className="vt-signin-other">
        Other teams
      </Link>
    </section>
  );
}
