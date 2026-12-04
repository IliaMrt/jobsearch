import type pg from "pg";
import type { EvaluatedJob } from "../types.js";

const UPSERT_CHUNK = 100;

export async function upsertFilterResults(
  client: pg.PoolClient,
  jobs: EvaluatedJob[],
): Promise<number> {
  if (!jobs.length) return 0;

  for (let i = 0; i < jobs.length; i += UPSERT_CHUNK) {
    const chunk = jobs.slice(i, i + UPSERT_CHUNK);
    await client.query(
      `
      INSERT INTO filter_results (
        job_id, rejected, score, work_track, reasons, soft_flags, payload, updated_at
      )
      SELECT
        job_id, rejected, score, work_track,
        reasons::jsonb, soft_flags::jsonb, payload::jsonb, now()
      FROM UNNEST(
        $1::text[], $2::boolean[], $3::float8[], $4::text[],
        $5::text[], $6::text[], $7::text[]
      ) AS t(
        job_id, rejected, score, work_track, reasons, soft_flags, payload
      )
      ON CONFLICT (job_id) DO UPDATE SET
        rejected = EXCLUDED.rejected,
        score = EXCLUDED.score,
        work_track = EXCLUDED.work_track,
        reasons = EXCLUDED.reasons,
        soft_flags = EXCLUDED.soft_flags,
        payload = EXCLUDED.payload,
        updated_at = now()
      `,
      [
        chunk.map((j) => j.id),
        chunk.map((j) => j.rejected),
        chunk.map((j) => j.score),
        chunk.map((j) => j.work_track),
        chunk.map((j) => JSON.stringify(j.reasons ?? [])),
        chunk.map((j) => JSON.stringify(j.soft_flags ?? [])),
        chunk.map((j) => JSON.stringify(j)),
      ],
    );
  }
  return jobs.length;
}
