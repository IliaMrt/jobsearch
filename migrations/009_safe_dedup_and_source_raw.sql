-- Safe dedup metadata + preserve source raw separately from filter payload

ALTER TABLE jobs
    ADD COLUMN IF NOT EXISTS dedup_method TEXT,
    ADD COLUMN IF NOT EXISTS dedup_confidence TEXT,
    ADD COLUMN IF NOT EXISTS description_fingerprint TEXT,
    ADD COLUMN IF NOT EXISTS source_raw JSONB;

-- Copy existing raw into source_raw once (filter must not overwrite source_raw)
UPDATE jobs
SET source_raw = raw
WHERE source_raw IS NULL AND raw IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_jobs_desc_fingerprint
    ON jobs (description_fingerprint)
    WHERE description_fingerprint IS NOT NULL AND description_fingerprint <> '';

-- Clear ALL soft-key / unknown duplicate links so they can be recomputed safely.
-- Exact canonical_key links will be re-applied by link_duplicate_jobs.
UPDATE jobs
SET
    duplicate_of_job_id = NULL,
    dedup_method = NULL,
    dedup_confidence = NULL
WHERE duplicate_of_job_id IS NOT NULL;
