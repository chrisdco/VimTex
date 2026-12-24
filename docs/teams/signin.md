# Signing in to a team

Members prove who they are without a password, an email address or an account elsewhere. A team can
also connect the sign-in service its school or company already has.

| Way in | Lasts | Where |
|---|---|---|
| Passkey, several per person | 30 days | `features/passkeys.ts` |
| Recovery code, ten per person, each works once | 30 days | `features/signin.ts` |
| One-time link from an admin, or from your own other device | 30 days | `features/people.ts` |
| The team's own service (OpenID Connect) | 1 day | `features/sso.ts`, protocol in `oidc.ts` |

`proofs.ts` holds what they share: one-time secrets, the limit on guessing, and sealed secrets.

## Decisions

- **The passkey is the whole sign-in**, so the device must check its owner (fingerprint, face or
  PIN). Passkeys are stored on the device, so nobody types a name. The team stores no attestation.
- **The page's address comes from the host.** Behind the web app's rewrite the Worker sees its own
  address. It takes the `Origin` header only when it is in `ALLOWED_ORIGINS`. The Node server only
  accepts its own address. Passkeys are tied to that site name, so `localhost` works and
  `127.0.0.1` does not.
- **One table for one-time secrets.** Passkey challenges and trips to the sign-in service are kept
  under a hash, with a purpose and an end time. Reading one deletes it in the same statement, before
  anything is awaited, so two requests can't both use it.
- **Using a recovery code signs out every other device** and closes their rooms, because it means a
  device was lost.
- **The last way in can't be removed.** For owners the team's service does not count as a way in.
- **People are matched by issuer and account number only.** Names and email addresses can change
  hands. We never ask the service for an email address.
- **Someone who was removed stays removed.** Their account at the service is remembered, so signing
  in again does not make them a new member. A new invite does.
- **Requiring the service is one rule in the session check** (`HELD`). Other ways in still start a
  session, but it opens nothing until the person has also signed in with the service. That is also
  how existing members and invited people link their account. Owners are never held.
- **Test first.** Nobody sees the button before an admin's own sign-in has worked. Only an admin who
  tested in the same session may require it, and every owner needs a passkey or codes by then.
  Changing the issuer, client ID or secret starts over.

## Threats

| Threat | What stops it | What is left |
|---|---|---|
| Guessing a code, link or invite | 80 random bits or more; 50 wrong tries in ten minutes stop that kind | Someone who knows the team's address can use up the tries and block it for ten minutes |
| Replaying a passkey answer or a return from the service | Each challenge and state works once, for 5 or 10 minutes | |
| A fake site asking for the passkey | The browser ties passkeys to the site; origin and site are checked again here | |
| Making you sign in as someone else | The state only counts in the browser that started, by a cookie | |
| A forged ID token | Signature, issuer, audience, end time and nonce are checked; no unsigned tokens | The service itself is trusted for the people it signs in |
| An admin pointing the server at a private address | Public https names only, no redirects, 8 seconds, 256 KB; Node also looks the name up | |
| A stolen copy of the database | Codes, links and sessions are hashes; the client secret is encrypted with a key from the server secret | |
| A stolen, signed-in browser | End that device from another one; the log shows new passkeys and codes | Until then the thief can add a passkey. We don't ask for proof again before that |
| A closed account at the service | Sessions from the service end after a day | A room that is already open stays open until it reconnects. Remove the member to close it now |

## Settings for whoever runs the server

`TEAM_SSO_HOSTS` lists sign-in services on a private or plain http address that the server may
read, such as `login.school.lan` or `127.0.0.1:5339`, separated by commas. A Worker cannot reach a
private network, so there it only helps in local tests. If the server secret changes, admins have to
enter the client secret again, and until they do, people who only sign in that way can't.

## Limits

- One service per team. No SAML and no automatic removal of members (SCIM).
- With Google, "can join by signing in" is only safe when the consent screen is Internal. Otherwise
  anyone with a Google account could join.
- The length of a sign-in is fixed; a team can't change it yet.
- A passkey works on the site name it was made on. If a team moves to another domain, people need a
  recovery code or a link once.

## Tokens when the sign-in is required

An API token works only if its maker linked an account at the required service (owners are exempt). Closing that
account at the service does not stop the token: remove the person from the team, or revoke the token.
