-- Identity fields for provider-aware URLs and conservative cross-source dedup

ALTER TABLE jobs
    ADD COLUMN IF NOT EXISTS source_url TEXT,
    ADD COLUMN IF NOT EXISTS apply_url TEXT,
    ADD COLUMN IF NOT EXISTS external_id TEXT,
    ADD COLUMN IF NOT EXISTS canonical_key TEXT,
    ADD COLUMN IF NOT EXISTS content_hash TEXT,
    ADD COLUMN IF NOT EXISTS content_quality TEXT NOT NULL DEFAULT 'full',
    ADD COLUMN IF NOT EXISTS duplicate_of_job_id TEXT REFERENCES jobs (id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_jobs_canonical_key
    ON jobs (canonical_key)
    WHERE canonical_key IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_jobs_external_id
    ON jobs (source, external_id)
    WHERE external_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_jobs_duplicate_of
    ON jobs (duplicate_of_job_id)
    WHERE duplicate_of_job_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_jobs_content_quality
    ON jobs (content_quality);
