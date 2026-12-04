import type pg from "pg";
import type { AppConfig } from "../types.js";
import { loadConfig } from "../shared/io.js";
import { sleep } from "../shared/io.js";
import { withClient } from "../db/index.js";

async function fetchCandidates(
  client: pg.PoolClient,
  openTtlHours: number,
  limit: number,
): Promise<{ id: string; url: string; source: string }[]> {
  const { rows } = await client.query(
    `SELECT j.id, j.url, j.source
     FROM filter_results f
     JOIN jobs j ON j.id = f.job_id
     LEFT JOIN job_actions a ON a.job_id = j.id
     WHERE f.rejected = false
       AND j.duplicate_of_job_id IS NULL
       AND a.job_id IS NULL
       AND lower(COALESCE(j.source, '')) LIKE '%linkedin%'
       AND COALESCE(j.availability_status, '') <> 'closed'
       AND (
         j.availability_status IS NULL OR j.availability_status = ''
         OR j.availability_status = 'unknown'
         OR (
           j.availability_status = 'open'
           AND (j.availability_checked_at IS NULL
                OR j.availability_checked_at < now() - ($1 * interval '1 hour'))
         )
       )
       AND j.content_quality IS DISTINCT FROM 'invalid_identity'
     ORDER BY f.score DESC NULLS LAST
     LIMIT $2`,
    [openTtlHours, limit],
  );
  return rows as { id: string; url: string; source: string }[];
}

async function setAvailability(
  client: pg.PoolClient,
  jobIds: string[],
  status: string,
): Promise<void> {
  if (!jobIds.length) return;
  await client.query(
    `UPDATE jobs SET availability_status = $1, availability_checked_at = now()
     WHERE id = ANY($2::text[])`,
    [status, jobIds],
  );
}

async function markFilterClosed(
  client: pg.PoolClient,
  jobIds: string[],
): Promise<void> {
  if (!jobIds.length) return;
  await client.query(
    `UPDATE filter_results SET rejected = true,
       reasons = COALESCE(reasons, '[]'::jsonb) || '["reject:job_closed"]'::jsonb,
       updated_at = now()
     WHERE job_id = ANY($1::text[])`,
    [jobIds],
  );
}

async function probeUrl(url: string, timeoutSec: number): Promise<"open" | "closed" | "unknown"> {
  if (!url) return "unknown";
  try {
    let r = await fetch(url, {
      method: "HEAD",
      redirect: "follow",
      signal: AbortSignal.timeout(timeoutSec * 1000),
    });
    if (r.status === 405 || r.status === 403) {
      r = await fetch(url, {
        method: "GET",
        redirect: "follow",
        signal: AbortSignal.timeout(timeoutSec * 1000),
      });
    }
    if (r.status === 404 || r.status === 410) return "closed";
    if (r.status >= 400) return "unknown";
    return "open";
  } catch {
    return "unknown";
  }
}

export async function runAvailability(configPath: string): Promise<Record<string, unknown>> {
  if (!process.env.DATABASE_URL) {
    return { status: "skipped", reason: "no DATABASE_URL" };
  }

  const cfg = loadConfig(configPath);
  const av = cfg.availability ?? {};
  if (av.enabled === false) return { status: "disabled", checked: 0 };

  const openTtl = Number(av.open_ttl_hours ?? 24);
  const maxChecks = Number(av.max_checks_per_run ?? 40);
  const pause = Number(av.pause_sec ?? 1);
  const timeout = Number(av.timeout_sec ?? 12);

  const metrics = {
    status: "ok",
    checked: 0,
    open: 0,
    closed: 0,
    unknown: 0,
  };

  await withClient(async (client) => {
    const candidates = await fetchCandidates(client, openTtl, maxChecks);
    for (const row of candidates) {
      const result = await probeUrl(row.url, timeout);
      metrics.checked += 1;
      if (result === "open") metrics.open += 1;
      else if (result === "closed") metrics.closed += 1;
      else metrics.unknown += 1;
      await setAvailability(client, [row.id], result);
      if (result === "closed") await markFilterClosed(client, [row.id]);
      if (pause > 0) await sleep(pause * 1000);
    }
  });

  console.log(`[availability] ${JSON.stringify(metrics)}`);
  return metrics;
}