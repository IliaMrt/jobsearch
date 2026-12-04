import type pg from "pg";
import type { Job } from "../types.js";
import {
  descriptionFingerprint,
  softKey,
} from "../identity/keys.js";

function textField(value: unknown): string | null {
  if (value == null) return null;
  const s = String(value).trim();
  return s || null;
}

export async function upsertJobs(
  client: pg.PoolClient,
  jobs: Job[],
  opts: { updateSourceRaw?: boolean } = {},
): Promise<number> {
  const updateSourceRaw = opts.updateSourceRaw !== false;
  if (!jobs.length) return 0;

  const sql = updateSourceRaw
    ? `
    INSERT INTO jobs (
      id, source, title, company, location, url, description,
      date_posted, raw, source_raw, first_seen_at, last_seen_at,
      source_url, apply_url, external_id, canonical_key,
      content_hash, content_quality, soft_key, description_fingerprint,
      availability_status, availability_checked_at
    ) VALUES (
      $1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10::jsonb,now(),now(),
      $11,$12,$13,$14,$15,$16,$17,$18,$19,$20
    )
    ON CONFLICT (id) DO UPDATE SET
      source = EXCLUDED.source,
      title = EXCLUDED.title,
      company = EXCLUDED.company,
      location = EXCLUDED.location,
      url = EXCLUDED.url,
      description = CASE
        WHEN length(COALESCE(EXCLUDED.description, ''))
             > length(COALESCE(jobs.description, ''))
        THEN EXCLUDED.description ELSE jobs.description END,
      date_posted = COALESCE(NULLIF(EXCLUDED.date_posted, ''), jobs.date_posted),
      raw = EXCLUDED.raw,
      source_raw = EXCLUDED.source_raw,
      source_url = COALESCE(EXCLUDED.source_url, jobs.source_url),
      apply_url = COALESCE(EXCLUDED.apply_url, jobs.apply_url),
      external_id = COALESCE(EXCLUDED.external_id, jobs.external_id),
      canonical_key = COALESCE(EXCLUDED.canonical_key, jobs.canonical_key),
      content_hash = COALESCE(EXCLUDED.content_hash, jobs.content_hash),
      content_quality = COALESCE(EXCLUDED.content_quality, jobs.content_quality),
      soft_key = COALESCE(EXCLUDED.soft_key, jobs.soft_key),
      description_fingerprint = COALESCE(
        EXCLUDED.description_fingerprint, jobs.description_fingerprint),
      availability_status = COALESCE(
        EXCLUDED.availability_status, jobs.availability_status),
      availability_checked_at = COALESCE(
        EXCLUDED.availability_checked_at, jobs.availability_checked_at),
      last_seen_at = now()
  `
    : `
    INSERT INTO jobs (
      id, source, title, company, location, url, description,
      date_posted, raw, source_raw, first_seen_at, last_seen_at,
      source_url, apply_url, external_id, canonical_key,
      content_hash, content_quality, soft_key, description_fingerprint
    ) VALUES (
      $1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10::jsonb,now(),now(),
      $11,$12,$13,$14,$15,$16,$17,$18
    )
    ON CONFLICT (id) DO UPDATE SET last_seen_at = jobs.last_seen_at
  `;

  let n = 0;
  for (const j of jobs) {
    if (!j.id) continue;
    const sk =
      textField(j.soft_key) || softKey(j.company || "", j.title || "") || null;
    const fp =
      textField(j.description_fingerprint) ||
      descriptionFingerprint(j.description || "") ||
      null;
    const raw = JSON.stringify(j);
    const avail = textField(j.availability_status);
    const params = [
      j.id,
      textField(j.source),
      textField(j.title),
      textField(j.company),
      textField(j.location),
      textField(j.url) || "",
      textField(j.description) || "",
      textField(j.date_posted) || "",
      raw,
      raw,
      textField(j.source_url),
      textField(j.apply_url),
      textField(j.external_id),
      textField(j.canonical_key),
      textField(j.content_hash),
      textField(j.content_quality) || "full",
      sk,
      fp,
    ];
    if (updateSourceRaw) {
      params.push(avail, avail ? new Date().toISOString() : null);
    }
    await client.query(sql, params);
    n += 1;
  }
  return n;
}

/** Dedup: exact canonical_key, then soft_key + fingerprint across sources. */
export async function linkDuplicateJobs(client: pg.PoolClient): Promise<number> {
  let linked = 0;

  const pass1 = await client.query(`
    WITH ranked AS (
      SELECT id, canonical_key,
        ROW_NUMBER() OVER (
          PARTITION BY canonical_key
          ORDER BY length(COALESCE(description,'')) DESC, first_seen_at ASC NULLS LAST, id ASC
        ) AS rn
      FROM jobs
      WHERE canonical_key IS NOT NULL AND canonical_key <> ''
        AND duplicate_of_job_id IS NULL
    ),
    reps AS (SELECT id, canonical_key FROM ranked WHERE rn = 1)
    UPDATE jobs j
    SET duplicate_of_job_id = r.id,
        dedup_method = 'canonical_key',
        dedup_confidence = 'exact'
    FROM ranked d
    JOIN reps r ON r.canonical_key = d.canonical_key
    WHERE j.id = d.id AND d.rn > 1 AND j.duplicate_of_job_id IS NULL
  `);
  linked += pass1.rowCount ?? 0;

  const pass2 = await client.query(`
    WITH eligible AS (
      SELECT soft_key, description_fingerprint
      FROM jobs
      WHERE soft_key IS NOT NULL AND soft_key <> '' AND soft_key <> '|'
        AND description_fingerprint IS NOT NULL AND description_fingerprint <> ''
        AND duplicate_of_job_id IS NULL
      GROUP BY soft_key, description_fingerprint
      HAVING COUNT(DISTINCT source) >= 2
    ),
    ranked AS (
      SELECT j.id, j.soft_key, j.description_fingerprint,
        ROW_NUMBER() OVER (
          PARTITION BY j.soft_key, j.description_fingerprint
          ORDER BY length(COALESCE(j.description,'')) DESC, j.first_seen_at ASC NULLS LAST, j.id ASC
        ) AS rn
      FROM jobs j
      JOIN eligible e
        ON e.soft_key = j.soft_key
       AND e.description_fingerprint = j.description_fingerprint
      WHERE j.duplicate_of_job_id IS NULL
    ),
    reps AS (
      SELECT id, soft_key, description_fingerprint FROM ranked WHERE rn = 1
    )
    UPDATE jobs j
    SET duplicate_of_job_id = r.id,
        dedup_method = 'soft_key+fingerprint',
        dedup_confidence = 'probable'
    FROM ranked d
    JOIN reps r
      ON r.soft_key = d.soft_key
     AND r.description_fingerprint = d.description_fingerprint
    WHERE j.id = d.id AND d.rn > 1 AND j.duplicate_of_job_id IS NULL
  `);
  linked += pass2.rowCount ?? 0;

  return linked;
}
