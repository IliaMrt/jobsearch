import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type pg from "pg";
import { withClient } from "./pool.js";

const MIGRATIONS_DIR = join(process.cwd(), "migrations");

export async function migrate(
  client?: pg.PoolClient,
): Promise<string[]> {
  const run = async (c: pg.PoolClient) => {
    const applied: string[] = [];
    await c.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version TEXT PRIMARY KEY,
        applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `);
    const { rows } = await c.query<{ version: string }>(
      "SELECT version FROM schema_migrations",
    );
    const done = new Set(rows.map((r) => r.version));

    const files = readdirSync(MIGRATIONS_DIR)
      .filter((f) => f.endsWith(".sql"))
      .sort();

    for (const version of files) {
      if (done.has(version)) continue;
      const sql = readFileSync(join(MIGRATIONS_DIR, version), "utf8");
      await c.query("BEGIN");
      try {
        await c.query(sql);
        await c.query(
          "INSERT INTO schema_migrations (version) VALUES ($1) ON CONFLICT (version) DO NOTHING",
          [version],
        );
        await c.query("COMMIT");
        applied.push(version);
      } catch (err) {
        await c.query("ROLLBACK");
        throw err;
      }
    }
    return applied;
  };

  if (client) return run(client);
  return withClient(run);
}
