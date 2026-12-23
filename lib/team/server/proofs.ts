/** Small tools shared by every way of signing in. Their tables are in features/signin.ts. */
import { hashSecret, newSecret, TeamError } from "./http.ts";
import type { TeamContext } from "./types.ts";

const MINUTE = 60 * 1000;
const ONCE_TTL_MS = 5 * MINUTE;
/** High enough that a stranger cannot easily fill it and keep everyone out. */
const MAX_OPEN = 10_000;

/** Remembers something under a new random secret, for one use within five minutes. */
export function keepOnce(ctx: TeamContext, kind: string, data: object, ttl = ONCE_TTL_MS): string {
  const secret = newSecret();
  ctx.sql.run(`DELETE FROM one_time WHERE expires_at <= ?`, ctx.now());
  const open = ctx.sql.all<{ n: number }>(`SELECT COUNT(*) AS n FROM one_time WHERE kind = ?`, kind)[0]!.n;
  if (open >= MAX_OPEN) throw new TeamError(429, "Too many people are signing in. Try again in a few minutes.");
  ctx.sql.run(
    `INSERT INTO one_time (hash, kind, data, expires_at) VALUES (?, ?, ?, ?)`,
    hashSecret(secret),
    kind,
    JSON.stringify(data),
    ctx.now() + ttl,
  );
  return secret;
}

/** Gives back what was kept and forgets it in the same step, so it can't be used twice. */
export function takeOnce<T>(ctx: TeamContext, kind: string, secret: string): T | null {
  const row = ctx.sql.all<{ data: string; expires_at: number }>(
    `DELETE FROM one_time WHERE hash = ? AND kind = ? RETURNING data, expires_at`,
    hashSecret(secret),
    kind,
  )[0];
  return row && row.expires_at > ctx.now() ? (JSON.parse(row.data) as T) : null;
}

const GUESS_WINDOW_MS = 10 * MINUTE;
const MAX_WRONG = 50;

/**
 * Call with the result of looking up a secret someone typed. After 50 wrong
 * ones in ten minutes the team refuses that kind of secret, right or wrong,
 * until the ten minutes are over.
 */
export function countGuess(ctx: TeamContext, kind: string, right: boolean): void {
  ctx.sql.run(`DELETE FROM wrong_guesses WHERE since <= ?`, ctx.now() - GUESS_WINDOW_MS);
  const wrong = ctx.sql.all<{ count: number }>(`SELECT count FROM wrong_guesses WHERE kind = ?`, kind)[0];
  if (wrong && wrong.count >= MAX_WRONG) {
    throw new TeamError(429, "Too many wrong tries. Wait ten minutes, then try again.");
  }
  if (right) return;
  ctx.sql.run(
    `INSERT INTO wrong_guesses (kind, since, count) VALUES (?, ?, 1)
     ON CONFLICT (kind) DO UPDATE SET count = count + 1`,
    kind,
    ctx.now(),
  );
}

/**
 * SQL that is true when a session `s` of member `m` has to finish with the
 * team's sign-in first. Owners never do: if the service breaks, they fix it.
 */
export const HELD = `(m.role <> 'owner' AND s.sso_until <= ? AND EXISTS
  (SELECT 1 FROM sso WHERE required = 1))`;
