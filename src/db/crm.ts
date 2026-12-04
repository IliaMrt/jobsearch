import type pg from "pg";
import { collapseBySoftKey } from "./notifications.js";

const CRM_STATUSES = new Set([
  "applied",
  "skipped",
  "maybe",
  "interview",
  "offer",
  "rejected_ext",
  "withdrawn",
]);

export async function inheritCrmBySoftKey(
  client: pg.PoolClient,
  jobId: string,
  status: string,
): Promise<number> {
  if (!["applied", "skipped", "maybe"].includes(status)) return 0;
  const { rows } = await client.query<{ soft_key: string | null }>(
    `SELECT soft_key FROM jobs WHERE id = $1`,
    [jobId],
  );
  const sk = rows[0]?.soft_key;
  if (!sk || sk === "|") return 0;
  const res = await client.query(
    `INSERT INTO job_actions (job_id, status, status_at, notes, updated_at)
     SELECT j.id, $2, now(), '[]'::jsonb, now()
     FROM jobs j
     LEFT JOIN job_actions a ON a.job_id = j.id
     WHERE j.soft_key = $1 AND j.id <> $3 AND a.job_id IS NULL
     ON CONFLICT (job_id) DO NOTHING`,
    [sk, status, jobId],
  );
  return res.rowCount ?? 0;
}

export async function upsertJobActionStatus(
  client: pg.PoolClient,
  jobId: string,
  status: string | null,
): Promise<Record<string, unknown>> {
  if (status != null && !CRM_STATUSES.has(status)) {
    throw new Error(`invalid job_actions status: ${status}`);
  }
  const { rows } = await client.query(
    `INSERT INTO job_actions (job_id, status, status_at, notes, updated_at)
     VALUES ($1, $2, now(), '[]'::jsonb, now())
     ON CONFLICT (job_id) DO UPDATE SET
       status = EXCLUDED.status,
       status_at = now(),
       updated_at = now()
     RETURNING job_id, status, status_at, updated_at`,
    [jobId, status],
  );
  const out = (rows[0] as Record<string, unknown>) ?? {};
  if (status) {
    const inherited = await inheritCrmBySoftKey(client, jobId, status);
    if (inherited) out.inherited_siblings = inherited;
  }
  return out;
}

export async function fetchKanbanBoard(
  client: pg.PoolClient,
): Promise<{ columns: { id: string; label: string; cards: Record<string, unknown>[] }[] }> {
  const { rows: newRows } = await client.query(
    `SELECT j.id, j.title, j.company, j.url, j.source, j.location, j.soft_key,
            ar.verdict AS ai_verdict, ar.score AS ai_score, f.score AS heuristic_score
     FROM ai_reviews ar
     JOIN jobs j ON j.id = ar.job_id
     LEFT JOIN filter_results f ON f.job_id = j.id
     LEFT JOIN job_actions a ON a.job_id = j.id
     WHERE lower(ar.verdict) IN ('apply', 'stretch')
       AND a.job_id IS NULL
       AND j.duplicate_of_job_id IS NULL
     ORDER BY ar.score DESC NULLS LAST, j.first_seen_at DESC`,
  );

  const { rows: actionRows } = await client.query(
    `SELECT j.id, j.title, j.company, j.url, j.source, j.location, j.soft_key,
            a.status AS crm_status, a.status_at,
            ar.verdict AS ai_verdict, ar.score AS ai_score
     FROM job_actions a
     JOIN jobs j ON j.id = a.job_id
     LEFT JOIN ai_reviews ar ON ar.job_id = j.id
     WHERE a.status IN ('applied', 'maybe', 'skipped')
       AND j.duplicate_of_job_id IS NULL
     ORDER BY a.status_at DESC NULLS LAST`,
  );

  const toCard = (r: pg.QueryResultRow) => ({
    id: r.id,
    title: r.title,
    company: r.company,
    url: r.url,
    source: r.source,
    location: r.location,
    ai_verdict: r.ai_verdict,
    ai_score: r.ai_score,
    crm_status: r.crm_status ?? null,
    status_at: r.status_at ?? null,
  });

  const columns = [
    {
      id: "new",
      label: "New",
      cards: collapseBySoftKey(newRows).map(toCard),
    },
    {
      id: "applied",
      label: "Applied",
      cards: collapseBySoftKey(
        actionRows.filter((r) => r.crm_status === "applied"),
      ).map(toCard),
    },
    {
      id: "maybe",
      label: "Maybe",
      cards: collapseBySoftKey(
        actionRows.filter((r) => r.crm_status === "maybe"),
      ).map(toCard),
    },
    {
      id: "skipped",
      label: "Skipped",
      cards: collapseBySoftKey(
        actionRows.filter((r) => r.crm_status === "skipped"),
      ).map(toCard),
    },
  ];

  return { columns };
}

export async function fetchJobDetail(
  client: pg.PoolClient,
  jobId: string,
): Promise<Record<string, unknown> | null> {
  const { rows } = await client.query(
    `SELECT j.*, a.status AS crm_status, a.status_at,
            ar.verdict AS ai_verdict, ar.score AS ai_score, ar.summary_de AS ai_summary,
            ar.risk_flags, ar.blockers, ar.pros
     FROM jobs j
     LEFT JOIN job_actions a ON a.job_id = j.id
     LEFT JOIN ai_reviews ar ON ar.job_id = j.id
     WHERE j.id = $1
     LIMIT 1`,
    [jobId],
  );
  return (rows[0] as Record<string, unknown>) ?? null;
}