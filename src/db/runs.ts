import type pg from "pg";

export async function startRun(
  client: pg.PoolClient,
  meta: Record<string, unknown> = {},
): Promise<number> {
  const { rows } = await client.query<{ id: string }>(
    `INSERT INTO runs (status, meta) VALUES ('running', $1::jsonb) RETURNING id`,
    [JSON.stringify(meta)],
  );
  return Number(rows[0]!.id);
}

export async function finishRun(
  client: pg.PoolClient,
  runId: number,
  data: {
    status?: string;
    collected?: number;
    filtered?: number;
    ai_new?: number;
    notified?: number;
    error?: string | null;
    meta?: Record<string, unknown>;
  },
): Promise<void> {
  await client.query(
    `UPDATE runs SET
      finished_at = now(),
      status = $2,
      collected = COALESCE($3, collected),
      filtered = COALESCE($4, filtered),
      ai_new = COALESCE($5, ai_new),
      notified = COALESCE($6, notified),
      error = $7,
      meta = COALESCE(meta, '{}'::jsonb) || COALESCE($8::jsonb, '{}'::jsonb)
     WHERE id = $1`,
    [
      runId,
      data.status ?? "ok",
      data.collected ?? null,
      data.filtered ?? null,
      data.ai_new ?? null,
      data.notified ?? null,
      data.error ?? null,
      data.meta ? JSON.stringify(data.meta) : null,
    ],
  );
}

export async function tryAdvisoryLock(
  client: pg.PoolClient,
  key = 0x4a4f4253,
): Promise<boolean> {
  const { rows } = await client.query<{ ok: boolean }>(
    "SELECT pg_try_advisory_lock($1) AS ok",
    [key],
  );
  return Boolean(rows[0]?.ok);
}

export async function advisoryUnlock(
  client: pg.PoolClient,
  key = 0x4a4f4253,
): Promise<void> {
  await client.query("SELECT pg_advisory_unlock($1)", [key]);
}
