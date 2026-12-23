import type { Sql, TeamFeature } from "./types.ts";

/**
 * Runs each feature's schema steps once, in order. Never edit a step that has
 * shipped: add one. Keep them additive so an older server can still read the data.
 */
export function migrateTeam(sql: Sql, features: TeamFeature[]): void {
  sql.run(`CREATE TABLE IF NOT EXISTS schema_steps (step TEXT PRIMARY KEY)`);
  const done = new Set(sql.all<{ step: string }>(`SELECT step FROM schema_steps`).map((r) => r.step));
  for (const feature of features) {
    for (const [i, statements] of (feature.schema ?? []).entries()) {
      const step = `${feature.name}:${i + 1}`;
      if (done.has(step)) continue;
      sql.transaction(() => {
        for (const statement of statements) sql.run(statement);
        sql.run(`INSERT INTO schema_steps (step) VALUES (?)`, step);
      });
    }
  }
}
