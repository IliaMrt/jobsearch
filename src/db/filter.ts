import type pg from "pg";
import type { EvaluatedJob } from "../types.js";

export async function upsertFilterResults(
  client: pg.PoolClient,
  jobs: EvaluatedJob[],
): Promise<number> {
  if (!jobs.length) return 0;
  const sql = `
    INSERT INTO filter_results (
      job_id, rejected, score, work_track, reasons, soft_flags, payload, updated_at
    ) VALUES ($1,$2,$3,$4,$5::jsonb,$6::jsonb,$7::jsonb,now())
    ON CONFLICT (job_id) DO UPDATE SET
      rejected = EXCLUDED.rejected,
      score = EXCLUDED.score,
      work_track = EXCLUDED.work_track,
      reasons = EXCLUDED.reasons,
      soft_flags = EXCLUDED.soft_flags,
      payload = EXCLUDED.payload,
      updated_at = now()
  `;
  let n = 0;
  for (const j of jobs) {
    await client.query(sql, [
      j.id,
      j.rejected,
      j.score,
      j.work_track,
      JSON.stringify(j.reasons ?? []),
      JSON.stringify(j.soft_flags ?? []),
      JSON.stringify(j),
    ]);
    n += 1;
  }
  return n;
}
