"use client";

import { useCallback, useState } from "react";
import { teamFetch } from "@/lib/team/client";
import type { TeamInfo } from "@/lib/team/contract";
import { ssoCallbackPath, type SsoSettings as Settings } from "@/lib/team/signin";
import { goToSso } from "@/lib/team/signin-client";
import { useSsoResult, useStep } from "../signin-parts";
import { Block, ConfirmButton, CopyOnce, ErrorLine, Field, useLoad, when } from "../ui";
import "@/app/team/signin.css";

type Answer = { sso: Settings | null };

/** The team's own sign-in service. For people who may manage sign-in; the server checks again. */
export function SsoSettings({ team }: { team: TeamInfo }) {
  const load = useCallback((signal: AbortSignal) => teamFetch<Answer>(team.id, "/sso", { signal }), [team.id]);
  const { data, error: loadError, reload } = useLoad(load);
  const [editing, setEditing] = useState(false);
  const result = useSsoResult();
  const step = useStep();
  const sso = data?.sso ?? null;

  const change = (body: object) =>
    void step.run(async () => {
      await teamFetch(team.id, "/sso", { method: "PATCH", body });
      reload();
    });

  return (
    <Block
      title="Team sign-in"
      intro="Let people sign in with the account they already have at your school or company. Works with services that support OpenID Connect, such as Microsoft Entra and Google Workspace."
    >
      <ErrorLine>{loadError ?? step.error ?? result.problem}</ErrorLine>
      {result.ok ? (
        <p role="status" className="vt-signin-ok">
          It works. You signed in with {sso?.name ?? "it"}, and that account is now linked to you.
        </p>
      ) : null}
      {!data ? null : editing ? (
        <Connect
          team={team}
          sso={sso}
          onClose={() => {
            setEditing(false);
            reload();
          }}
        />
      ) : !sso ? (
        <button type="button" className="vt-team-btn vt-signin-first" onClick={() => setEditing(true)}>
          Connect a sign-in service
        </button>
      ) : (
        <>
          <div className="vt-signin-rows">
            <div>
              <p>
                {sso.name}
                <small className="vt-signin-wrap">{sso.issuer}</small>
                <small>
                  {sso.testedAt
                    ? `Tested ${when(sso.testedAt)}. People see “Continue with ${sso.name}” when they sign in.`
                    : "Not tested yet, so only owners and admins can try it."}
                </small>
              </p>
              <span className="vt-team-actions">
                <button
                  type="button"
                  className={sso.testedAt ? "vt-team-btn" : "vt-team-btn vt-team-btn--solid"}
                  disabled={step.busy}
                  onClick={() => void step.run(() => goToSso(team.id, { link: true, back: "settings" }))}
                >
                  Test it yourself
                </button>
                <button type="button" className="vt-team-btn vt-team-btn--quiet" onClick={() => setEditing(true)}>
                  Edit
                </button>
              </span>
            </div>
          </div>
          <div className="vt-signin-choices">
            <Field
              label="People who are not in the team yet"
              hint={
                sso.joinRole
                  ? `Anyone who can sign in at this service can join as a ${sso.joinRole}. Check there who that includes.`
                  : "They need an invite first. Then they link their account."
              }
            >
              <select
                className="vt-team-input"
                value={sso.joinRole ?? ""}
                disabled={step.busy}
                onChange={(e) => change({ joinRole: e.target.value || null })}
              >
                <option value="">Can’t join by signing in</option>
                <option value="guest">Can join as guests</option>
                <option value="member">Can join as members</option>
              </select>
            </Field>
            <div>
              <p className="vt-signin-label">{sso.required ? `${sso.name} is required` : `Require ${sso.name}`}</p>
              <p className="vt-team-note">
                Everyone except owners has to use {sso.name}, once a day. Someone whose account is closed
                there loses access here within a day. Owners can always use a passkey or a recovery code too, in
                case the service is down.
              </p>
              {sso.required ? (
                <button type="button" className="vt-team-btn" disabled={step.busy} onClick={() => change({ required: false })}>
                  Stop requiring it
                </button>
              ) : !sso.testedByYou ? (
                <p className="vt-team-note">To require it, test it yourself in this browser first.</p>
              ) : sso.ownersWithoutOwnWay.length > 0 ? (
                <p className="vt-team-note">
                  Before you can require it, these owners need a passkey or recovery codes:{" "}
                  {sso.ownersWithoutOwnWay.join(", ")}.
                </p>
              ) : (
                <ConfirmButton
                  question="Require it now? Members, guests and other admins have to link their account the next time they open the team."
                  confirm={`Require ${sso.name}`}
                  onConfirm={() => change({ required: true })}
                >
                  Require it
                </ConfirmButton>
              )}
            </div>
          </div>
          <ConfirmButton
            question={`Remove ${sso.name}? People who only sign in with it will need a sign-in link from an admin.`}
            confirm="Remove"
            onConfirm={() =>
              void step.run(async () => {
                await teamFetch(team.id, "/sso", { method: "DELETE" });
                reload();
              })
            }
          >
            Remove {sso.name}
          </ConfirmButton>
        </>
      )}
    </Block>
  );
}

function Connect({ team, sso, onClose }: { team: TeamInfo; sso: Settings | null; onClose: () => void }) {
  const [form, setForm] = useState({
    name: sso?.name ?? "",
    issuer: sso?.issuer ?? "",
    clientId: sso?.clientId ?? "",
    clientSecret: "",
  });
  const { busy, error, run } = useStep();
  const field = (key: keyof typeof form) => ({
    value: form[key],
    onChange: (e: { target: { value: string } }) => setForm({ ...form, [key]: e.target.value }),
    autoComplete: "off",
    className: "vt-team-input",
  });
  const keepsSecret = sso !== null && form.issuer === sso.issuer;
  return (
    <form
      className="vt-signin-form"
      onSubmit={(e) => {
        e.preventDefault();
        void run(async () => {
          await teamFetch(team.id, "/sso", { method: "POST", body: form });
          onClose();
        });
      }}
    >
      <CopyOnce
        label="Return address (redirect URI)"
        value={window.location.origin + ssoCallbackPath(team.id)}
        note="Register VimTex as a web application at your sign-in service, with exactly this address. It then gives you the client ID and secret."
      />
      <details>
        <summary>Steps for Microsoft Entra</summary>
        <ol>
          <li>In the Entra admin center, open App registrations and choose New registration.</li>
          <li>Pick “Accounts in this organizational directory only”.</li>
          <li>Under Redirect URI choose Web and paste the return address.</li>
          <li>Under Certificates and secrets, add a client secret and copy its value.</li>
          <li>The issuer is https://login.microsoftonline.com/ then your tenant ID, then /v2.0.</li>
        </ol>
      </details>
      <details>
        <summary>Steps for Google Workspace</summary>
        <ol>
          <li>In the Google Cloud console, open the OAuth consent screen and set the user type to Internal.</li>
          <li>Under Credentials, create an OAuth client ID of type Web application.</li>
          <li>Add the return address under Authorized redirect URIs.</li>
          <li>The issuer is https://accounts.google.com.</li>
        </ol>
      </details>
      <Field label="Name on the button" hint={`People see “Continue with ${form.name || "…"}”.`}>
        <input required maxLength={40} placeholder="University login" {...field("name")} />
      </Field>
      <Field label="Issuer address" hint="Copy it exactly, including a slash at the end if there is one.">
        <input required type="url" placeholder="https://login.example.edu" {...field("issuer")} />
      </Field>
      <Field label="Client ID">
        <input required {...field("clientId")} />
      </Field>
      <Field
        label="Client secret"
        hint={keepsSecret ? "Leave this empty to keep the one you saved." : "Stored encrypted. It is never shown again."}
      >
        <input required={!keepsSecret} type="password" {...field("clientSecret")} />
      </Field>
      {sso ? (
        <p className="vt-team-note">Saving means testing again. Until then nobody else can use it, and it is not required.</p>
      ) : null}
      <ErrorLine>{error}</ErrorLine>
      <div className="vt-team-actions">
        <button type="submit" disabled={busy} className="vt-team-btn vt-team-btn--solid">
          Save, then test
        </button>
        <button type="button" className="vt-team-btn vt-team-btn--quiet" onClick={onClose}>
          Cancel
        </button>
      </div>
    </form>
  );
}
