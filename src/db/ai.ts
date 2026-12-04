import type pg from "pg";
import type { EvaluatedJob } from "../types.js";
import { collapseBySoftKey } from "./notifications.js";

export interface PendingAiJob extends EvaluatedJob {
  ai_lane?: string;
}

function rowsToJobs(rows: pg.QueryResultRow[]): PendingAiJob[] {
  return rows.map((r) => {
    const payload =
      typeof r.payload === "object" && r.payload ? (r.payload as Record<string, unknown>) : {};
    return {
      id: String(r.id),
      source: String(r.source ?? ""),
      title: String(r.title ?? ""),
      company: String(r.company ?? ""),
      location: String(r.location ?? ""),
      is_remote_flag: Boolean(payload.is_remote_flag ?? r.is_remote_flag),
      url: String(r.url ?? ""),
      description: String(r.description ?? ""),
      date_posted: String(r.date_posted ?? ""),
      job_type: String(r.job_type ?? ""),
      collected_at: String(r.collected_at ?? ""),
      rejected: false,
      score: Number(r.score ?? 0),
      reasons: Array.isArray(r.reasons) ? (r.reasons as string[]) : [],
      soft_flags: Array.isArray(r.soft_flags) ? (r.soft_flags as string[]) : [],
      matched_stack_groups: {},
      matched_prefer: [],
      matched_remote: [],
      matched_sql: [],
      matched_clickhouse: [],
      matched_nest: [],
      matched_german: [],
      max_years_detected: 0,
      work_track: (r.work_track as PendingAiJob["work_track"]) ?? "remote",
      hybrid_track: Boolean(payload.hybrid_track),
      offline_track: Boolean(payload.offline_track),
      office_city: null,
      office_distance_km: null,
      hybrid_office_city: null,
      hybrid_distance_km: null,
      soft_key: r.soft_key != null ? String(r.soft_key) : null,
      ai_lane: String(r.ai_lane ?? "high"),
    };
  });
}

const BASE_WHERE = `
  f.rejected = false
  AND j.duplicate_of_job_id IS NULL
  AND COALESCE(j.availability_status, '') <> 'closed'
  AND (
    lower(COALESCE(j.source, '')) NOT LIKE '%linkedin%'
    OR j.availability_status = 'open'
  )
  AND j.content_quality IS DISTINCT FROM 'invalid_identity'
  AND COALESCE(f.work_track, 'remote') IN ('remote', 'offline')
  AND a.job_id IS NULL
  AND NOT EXISTS (
    SELECT 1 FROM ai_reviews ar
    JOIN jobs j2 ON j2.id = ar.job_id
    WHERE j2.canonical_key IS NOT NULL
      AND j2.canonical_key = j.canonical_key
      AND ar.prompt_version = $1
      AND ar.model = $2
  )
  AND NOT EXISTS (
    SELECT 1 FROM jobs j_sk
    JOIN job_actions ja ON ja.job_id = j_sk.id
    WHERE j.soft_key IS NOT NULL AND j.soft_key <> '' AND j.soft_key <> '|'
      AND j_sk.soft_key = j.soft_key
      AND ja.status IN ('applied', 'skipped', 'interview', 'offer', 'rejected_ext', 'withdrawn')
  )
`;

export async function fetchPendingAi(
  client: pg.PoolClient,
  opts: {
    promptVersion: number;
    model: string;
    minHeuristicScore: number;
    maxJobs: number;
    highMin?: number;
    recallMin?: number;
    recallQuota?: number;
  },
): Promise<PendingAiJob[]> {
  const highMin = opts.highMin ?? opts.minHeuristicScore;
  const recallMin = opts.recallMin ?? 10;
  let highQuota = Math.max(1, Math.floor(opts.maxJobs * 0.6));
  let recallQuota = Math.max(0, opts.maxJobs - highQuota);
  if (opts.recallQuota != null) recallQuota = opts.recallQuota;

  const select = `
    SELECT j.id, j.source, j.title, j.company, j.location, j.url, j.description,
           j.soft_key, f.score, f.reasons, f.soft_flags, f.work_track, f.payload,
           $3::text AS ai_lane
    FROM filter_results f
    JOIN jobs j ON j.id = f.job_id
    LEFT JOIN ai_reviews a
      ON a.job_id = f.job_id AND a.prompt_version = $1 AND a.model = $2
    WHERE ${BASE_WHERE} AND f.score >= $4
    ORDER BY f.score DESC, j.first_seen_at DESC NULLS LAST
    LIMIT $5`;

  const recallSelect = `
    SELECT j.id, j.source, j.title, j.company, j.location, j.url, j.description,
           j.soft_key, f.score, f.reasons, f.soft_flags, f.work_track, f.payload,
           'recall'::text AS ai_lane
    FROM filter_results f
    JOIN jobs j ON j.id = f.job_id
    LEFT JOIN ai_reviews a
      ON a.job_id = f.job_id AND a.prompt_version = $1 AND a.model = $2
    WHERE ${BASE_WHERE}
      AND f.score >= $4 AND f.score < $5
      AND (
        f.work_track = 'offline'
        OR j.title ILIKE '%node%' OR j.title ILIKE '%typescript%' OR j.title ILIKE '%backend%'
        OR j.description ILIKE '%node%' OR j.description ILIKE '%typescript%'
      )
    ORDER BY f.score DESC, j.first_seen_at DESC NULLS LAST
    LIMIT $6`;

  const { rows: highRows } = await client.query(
    select,
    [opts.promptVersion, opts.model, "high", highMin, highQuota],
  );
  const { rows: recallRows } = await client.query(recallSelect, [
    opts.promptVersion,
    opts.model,
    "recall",
    recallMin,
    highMin,
    recallQuota + Math.max(0, highQuota - highRows.length),
  ]);

  const merged = rowsToJobs([...highRows, ...recallRows]);
  const seen = new Set<string>();
  const uniq: PendingAiJob[] = [];
  for (const j of merged) {
    if (seen.has(j.id)) continue;
    seen.add(j.id);
    uniq.push(j);
  }
  return collapseBySoftKey(uniq).slice(0, opts.maxJobs);
}

export async function insertAiReview(
  client: pg.PoolClient,
  row: {
    job_id: string;
    ai: Record<string, unknown>;
    model: string;
    prompt_version: number;
    usage?: Record<string, unknown>;
    heuristic_score?: number;
    search_track?: string | null;
  },
): Promise<void> {
  const ai = row.ai;
  await client.query(
    `INSERT INTO ai_reviews (
      job_id, verdict, score, risk_flags, blockers, pros, summary_de,
      stack_fit, remote_fit, language_fit, level_fit,
      model, prompt_version, usage, raw, created_at
    ) VALUES (
      $1, $2, $3, $4::jsonb, $5::jsonb, $6::jsonb, $7,
      $8, $9, $10, $11,
      $12, $13, $14::jsonb, $15::jsonb, now()
    )
    ON CONFLICT (job_id) DO UPDATE SET
      verdict = EXCLUDED.verdict,
      score = EXCLUDED.score,
      risk_flags = EXCLUDED.risk_flags,
      blockers = EXCLUDED.blockers,
      pros = EXCLUDED.pros,
      summary_de = EXCLUDED.summary_de,
      stack_fit = EXCLUDED.stack_fit,
      remote_fit = EXCLUDED.remote_fit,
      language_fit = EXCLUDED.language_fit,
      level_fit = EXCLUDED.level_fit,
      model = EXCLUDED.model,
      prompt_version = EXCLUDED.prompt_version,
      usage = EXCLUDED.usage,
      raw = EXCLUDED.raw,
      created_at = now()`,
    [
      row.job_id,
      String(ai.verdict ?? "skip").toLowerCase(),
      ai.score != null ? Number(ai.score) : null,
      JSON.stringify(ai.risk_flags ?? []),
      JSON.stringify(ai.blockers ?? []),
      JSON.stringify(ai.pros ?? []),
      ai.summary_de ?? null,
      ai.stack_fit ?? null,
      ai.remote_fit ?? null,
      ai.language_fit ?? null,
      ai.level_fit ?? null,
      row.model,
      row.prompt_version,
      JSON.stringify(row.usage ?? {}),
      JSON.stringify({
        ai,
        heuristic_score: row.heuristic_score,
        ...(row.search_track ? { search_track: row.search_track } : {}),
      }),
    ],
  );
}