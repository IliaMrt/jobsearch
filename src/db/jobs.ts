import type pg from "pg";
import type { Job } from "../types.js";
import {
  descriptionFingerprint,
  softKey,
} from "../identity/keys.js";

const UPSERT_CHUNK = 80;

function textField(value: unknown): string | null {
  if (value == null) return null;
  const s = String(value).trim();
  return s || null;
}

type PreparedJob = {
  id: string;
  source: string | null;
  title: string | null;
  company: string | null;
  location: string | null;
  url: string;
  description: string;
  date_posted: string;
  raw: string;
  source_url: string | null;
  apply_url: string | null;
  external_id: string | null;
  canonical_key: string | null;
  content_hash: string | null;
  content_quality: string;
  soft_key: string | null;
  description_fingerprint: string | null;
  availability_status: string | null;
  availability_checked_at: string | null;
};

function prepareJob(j: Job): PreparedJob | null {
  if (!j.id) return null;
  const sk =
    textField(j.soft_key) || softKey(j.company || "", j.title || "") || null;
  const fp =
    textField(j.description_fingerprint) ||
    descriptionFingerprint(j.description || "") ||
    null;
  const raw = JSON.stringify(j);
  const avail = textField(j.availability_status);
  return {
    id: j.id,
    source: textField(j.source),
    title: textField(j.title),
    company: textField(j.company),
    location: textField(j.location),
    url: textField(j.url) || "",
    description: textField(j.description) || "",
    date_posted: textField(j.date_posted) || "",
    raw,
    source_url: textField(j.source_url),
    apply_url: textField(j.apply_url),
    external_id: textField(j.external_id),
    canonical_key: textField(j.canonical_key),
    content_hash: textField(j.content_hash),
    content_quality: textField(j.content_quality) || "full",
    soft_key: sk,
    description_fingerprint: fp,
    availability_status: avail,
    availability_checked_at: avail ? new Date().toISOString() : null,
  };
}

async function upsertChunkFull(
  client: pg.PoolClient,
  rows: PreparedJob[],
): Promise<void> {
  await client.query(
    `
    INSERT INTO jobs (
      id, source, title, company, location, url, description,
      date_posted, raw, source_raw, first_seen_at, last_seen_at,
      source_url, apply_url, external_id, canonical_key,
      content_hash, content_quality, soft_key, description_fingerprint,
      availability_status, availability_checked_at
    )
    SELECT
      id, source, title, company, location, url, description,
      date_posted, raw::jsonb, source_raw::jsonb, now(), now(),
      source_url, apply_url, external_id, canonical_key,
      content_hash, content_quality, soft_key, description_fingerprint,
      availability_status, availability_checked_at::timestamptz
    FROM UNNEST(
      $1::text[], $2::text[], $3::text[], $4::text[], $5::text[],
      $6::text[], $7::text[], $8::text[], $9::text[], $10::text[],
      $11::text[], $12::text[], $13::text[], $14::text[], $15::text[],
      $16::text[], $17::text[], $18::text[], $19::text[], $20::text[]
    ) AS t(
      id, source, title, company, location, url, description,
      date_posted, raw, source_raw, source_url, apply_url, external_id,
      canonical_key, content_hash, content_quality, soft_key,
      description_fingerprint, availability_status, availability_checked_at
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
    `,
    [
      rows.map((r) => r.id),
      rows.map((r) => r.source),
      rows.map((r) => r.title),
      rows.map((r) => r.company),
      rows.map((r) => r.location),
      rows.map((r) => r.url),
      rows.map((r) => r.description),
      rows.map((r) => r.date_posted),
      rows.map((r) => r.raw),
      rows.map((r) => r.raw),
      rows.map((r) => r.source_url),
      rows.map((r) => r.apply_url),
      rows.map((r) => r.external_id),
      rows.map((r) => r.canonical_key),
      rows.map((r) => r.content_hash),
      rows.map((r) => r.content_quality),
      rows.map((r) => r.soft_key),
      rows.map((r) => r.description_fingerprint),
      rows.map((r) => r.availability_status),
      rows.map((r) => r.availability_checked_at),
    ],
  );
}

async function upsertChunkTouch(
  client: pg.PoolClient,
  rows: PreparedJob[],
): Promise<void> {
  await client.query(
    `
    INSERT INTO jobs (
      id, source, title, company, location, url, description,
      date_posted, raw, source_raw, first_seen_at, last_seen_at,
      source_url, apply_url, external_id, canonical_key,
      content_hash, content_quality, soft_key, description_fingerprint
    )
    SELECT
      id, source, title, company, location, url, description,
      date_posted, raw::jsonb, source_raw::jsonb, now(), now(),
      source_url, apply_url, external_id, canonical_key,
      content_hash, content_quality, soft_key, description_fingerprint
    FROM UNNEST(
      $1::text[], $2::text[], $3::text[], $4::text[], $5::text[],
      $6::text[], $7::text[], $8::text[], $9::text[], $10::text[],
      $11::text[], $12::text[], $13::text[], $14::text[], $15::text[],
      $16::text[], $17::text[], $18::text[]
    ) AS t(
      id, source, title, company, location, url, description,
      date_posted, raw, source_raw, source_url, apply_url, external_id,
      canonical_key, content_hash, content_quality, soft_key,
      description_fingerprint
    )
    ON CONFLICT (id) DO UPDATE SET last_seen_at = jobs.last_seen_at
    `,
    [
      rows.map((r) => r.id),
      rows.map((r) => r.source),
      rows.map((r) => r.title),
      rows.map((r) => r.company),
      rows.map((r) => r.location),
      rows.map((r) => r.url),
      rows.map((r) => r.description),
      rows.map((r) => r.date_posted),
      rows.map((r) => r.raw),
      rows.map((r) => r.raw),
      rows.map((r) => r.source_url),
      rows.map((r) => r.apply_url),
      rows.map((r) => r.external_id),
      rows.map((r) => r.canonical_key),
      rows.map((r) => r.content_hash),
      rows.map((r) => r.content_quality),
      rows.map((r) => r.soft_key),
      rows.map((r) => r.description_fingerprint),
    ],
  );
}

export async function upsertJobs(
  client: pg.PoolClient,
  jobs: Job[],
  opts: { updateSourceRaw?: boolean } = {},
): Promise<number> {
  const updateSourceRaw = opts.updateSourceRaw !== false;
  const prepared = jobs
    .map(prepareJob)
    .filter((r): r is PreparedJob => r != null);
  if (!prepared.length) return 0;

  for (let i = 0; i < prepared.length; i += UPSERT_CHUNK) {
    const chunk = prepared.slice(i, i + UPSERT_CHUNK);
    if (updateSourceRaw) await upsertChunkFull(client, chunk);
    else await upsertChunkTouch(client, chunk);
  }
  return prepared.length;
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
