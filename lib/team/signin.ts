/** JSON shapes and sentences about signing in, shared by server and browser. */
import type { TeamRole } from "./policy.ts";

/** What anyone who has the team's address may know before signing in. */
export type SignInOptions = {
  team: string;
  /** The team's own sign-in, once an admin has tested it. */
  sso: { name: string; required: boolean } | null;
  /** Someone signed in another way, who has to finish with the team's sign-in. */
  held: { name: string; linked: boolean } | null;
};

export type Passkey = {
  id: string;
  name: string;
  createdAt: number;
  lastUsedAt: number | null;
};

export type MySignIn = {
  passkeys: Passkey[];
  codesLeft: number;
  sso: { name: string; required: boolean; linked: boolean } | null;
};

export type SsoSettings = {
  name: string;
  issuer: string;
  clientId: string;
  /** Role for people who arrive without an invite. Null: they are turned away. */
  joinRole: "member" | "guest" | null;
  /** When a sign-in last worked with these details. Null: nobody can use it yet. */
  testedAt: number | null;
  /** You tested it in this browser session, so you may require it. */
  testedByYou: boolean;
  required: boolean;
  /** Owners who could not get in if the sign-in service were down. */
  ownersWithoutOwnWay: string[];
};

export const SSO_JOIN_ROLES: readonly TeamRole[] = ["member", "guest"];

/** Where the sign-in service sends people back. The admin registers this address there. */
export function ssoCallbackPath(teamId: string): string {
  return `/api/teams/${teamId}/sso/callback`;
}

/**
 * Why a sign-in with the team's service failed. Only the short word travels in
 * the address bar, so nobody can put their own sentence on our page.
 */
export const SSO_PROBLEMS = {
  cancelled: "Sign-in was cancelled.",
  expired: "That sign-in took too long or was already used. Try again.",
  unreachable: "The sign-in service did not answer.",
  discovery: "No sign-in settings were found at the issuer address, or they are for another issuer.",
  refused: "The sign-in service did not accept the request. Check the client ID, secret and return address.",
  invalid: "The answer from the sign-in service did not pass our checks, so nobody was signed in.",
  unknown: "You are not in this team yet. Ask for an invite, open it, then sign in here.",
  removed: "You were removed from this team. To come back, ask for a new invite.",
  taken: "That account is already linked to someone else in this team.",
  other: "You are linked to a different account at this sign-in service. Use that one.",
  full: "This team is full. Ask an admin to make room.",
} as const;
export type SsoProblemCode = keyof typeof SSO_PROBLEMS;

export function ssoProblem(code: string | null): string | null {
  return code && Object.hasOwn(SSO_PROBLEMS, code) ? SSO_PROBLEMS[code as SsoProblemCode] : null;
}
