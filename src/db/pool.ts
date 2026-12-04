import pg from "pg";
import { config as loadDotenv } from "dotenv";

loadDotenv();

const { Pool } = pg;

let pool: pg.Pool | null = null;

export function databaseUrl(): string {
  const url = (process.env.DATABASE_URL ?? "").trim();
  if (!url) {
    throw new Error(
      "DATABASE_URL is required. Copy .env.example and set a Postgres URL (e.g. postgresql://user:pass@localhost:5432/jobsearch_ts).",
    );
  }
  return url;
}

export function getPool(): pg.Pool {
  if (!pool) {
    pool = new Pool({ connectionString: databaseUrl() });
  }
  return pool;
}

export async function withClient<T>(
  fn: (client: pg.PoolClient) => Promise<T>,
): Promise<T> {
  const client = await getPool().connect();
  try {
    return await fn(client);
  } finally {
    client.release();
  }
}

export async function closePool(): Promise<void> {
  if (pool) {
    await pool.end();
    pool = null;
  }
}
