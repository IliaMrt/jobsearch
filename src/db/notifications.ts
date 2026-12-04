import type pg from "pg";

export function collapseBySoftKey<T extends { soft_key?: string | null; id?: string }>(
  rows: T[],
  limit?: number,
): T[] {
  const seen = new Set<string>();
  const out: T[] = [];
  for (const r of rows) {
    const sk = String(r.soft_key ?? "").trim();
    if (sk && sk !== "|") {
      if (seen.has(sk)) continue;
      seen.add(sk);
    }
    out.push(r);
    if (limit != null && out.length >= limit) break;
  }
  return out;
}

export async function fetchPendingNotifications(
  client: pg.PoolClient,
  opts: {
    keepVerdicts: string[];
    channel?: string;
    limit?: number;
  },
): Promise<Record<string, unknown>[]> {
  const channel = opts.channel ?? "telegram";
  const limit = opts.limit ?? 50;
  const fetchLimit = Math.max(limit * 5, 50);
  const verdicts = opts.keepVerdicts.map((v) => v.toLowerCase());

  const { rows } = await client.query(
    `SELECT
      a.job_id AS id,
      j.title, j.company, j.url, j.source, j.location, j.soft_key,
      a.verdict, a.score AS ai_score, a.risk_flags, a.blockers, a.pros,
      a.summary_de, a.stack_fit, a.remote_fit, a.language_fit, a.level_fit,
      a.model, (a.raw->>'heuristic_score')::int AS heuristic_score
    FROM ai_reviews a
    JOIN jobs j ON j.id = a.job_id
    LEFT JOIN notifications n ON n.job_id = a.job_id AND n.channel = $1
    WHERE lower(a.verdict) = ANY($2::text[])
      AND n.job_id IS NULL
      AND j.duplicate_of_job_id IS NULL
      AND COALESCE(j.availability_status, '') <> 'closed'
      AND (
        lower(COALESCE(j.source, '')) NOT LIKE '%linkedin%'
        OR j.availability_status = 'open'
      )
      AND j.content_quality IS DISTINCT FROM 'invalid_identity'
      AND NOT EXISTS (
        SELECT 1 FROM jobs j_sk
        JOIN job_actions ja ON ja.job_id = j_sk.id
        WHERE j.soft_key IS NOT NULL AND j.soft_key <> '' AND j.soft_key <> '|'
          AND j_sk.soft_key = j.soft_key
          AND ja.status IN ('applied', 'skipped', 'maybe', 'interview', 'offer', 'rejected_ext', 'withdrawn')
      )
    ORDER BY a.score DESC NULLS LAST, a.created_at ASC
    LIMIT $3`,
    [channel, verdicts, fetchLimit],
  );

  return collapseBySoftKey(rows as Record<string, unknown>[], limit);
}

export async function markNotified(
  client: pg.PoolClient,
  jobId: string,
  channel = "telegram",
  messageId?: string | null,
): Promise<void> {
  await client.query(
    `INSERT INTO notifications (job_id, channel, message_id, sent_at)
     VALUES ($1, $2, $3, now())
     ON CONFLICT (job_id, channel) DO NOTHING`,
    [jobId, channel, messageId ?? null],
  );
}