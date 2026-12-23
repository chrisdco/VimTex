import type { Sql } from "./types.ts";

/**
 * Each step runs once, in order. Never edit a step that has shipped: add one.
 * Keep them additive so an older server can still read the data.
 */
const STEPS: string[][] = [
  [
    `CREATE TABLE team (id TEXT PRIMARY KEY, name TEXT NOT NULL, created_at INTEGER NOT NULL)`,
    `CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)`,
    `CREATE TABLE members (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, role TEXT NOT NULL,
      joined_at INTEGER NOT NULL, last_seen_at INTEGER, removed_at INTEGER)`,
    `CREATE TABLE sessions (
      id TEXT PRIMARY KEY, token_hash TEXT NOT NULL UNIQUE, member_id TEXT NOT NULL,
      device TEXT NOT NULL, created_at INTEGER NOT NULL, last_seen_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL)`,
    `CREATE INDEX sessions_member ON sessions(member_id)`,
    `CREATE TABLE sign_in_links (
      token_hash TEXT PRIMARY KEY, member_id TEXT NOT NULL, expires_at INTEGER NOT NULL)`,
    `CREATE TABLE invites (
      id TEXT PRIMARY KEY, token_hash TEXT NOT NULL UNIQUE, role TEXT NOT NULL,
      note TEXT NOT NULL, created_by TEXT NOT NULL, created_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL, max_uses INTEGER NOT NULL, uses INTEGER NOT NULL DEFAULT 0)`,
    `CREATE TABLE rooms (
      id TEXT PRIMARY KEY, title TEXT NOT NULL, default_access TEXT NOT NULL,
      link_policy TEXT NOT NULL, added_by TEXT NOT NULL, added_at INTEGER NOT NULL,
      opened_at INTEGER)`,
    `CREATE TABLE room_grants (
      room_id TEXT NOT NULL, member_id TEXT NOT NULL, access TEXT NOT NULL,
      PRIMARY KEY (room_id, member_id))`,
    `CREATE TABLE audit (
      id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, actor_id TEXT,
      actor_name TEXT NOT NULL, action TEXT NOT NULL, target TEXT, detail TEXT NOT NULL)`,
    `CREATE INDEX audit_at ON audit(at)`,
  ],
];

export function migrateTeam(sql: Sql): void {
  sql.run(`CREATE TABLE IF NOT EXISTS schema_steps (step INTEGER PRIMARY KEY)`);
  const done = Number(
    sql.all<{ n: number }>(`SELECT COUNT(*) AS n FROM schema_steps`)[0]!.n,
  );
  for (let i = done; i < STEPS.length; i += 1) {
    sql.transaction(() => {
      for (const statement of STEPS[i]!) sql.run(statement);
      sql.run(`INSERT INTO schema_steps (step) VALUES (?)`, i + 1);
    });
  }
}
