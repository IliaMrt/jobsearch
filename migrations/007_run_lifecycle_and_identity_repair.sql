-- Run lifecycle visibility + identity quarantine marker support

ALTER TABLE runs
    ADD COLUMN IF NOT EXISTS stage TEXT,
    ADD COLUMN IF NOT EXISTS heartbeat_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS owner_pid INTEGER,
    ADD COLUMN IF NOT EXISTS owner_host TEXT;

CREATE INDEX IF NOT EXISTS idx_runs_status_heartbeat
    ON runs (status, heartbeat_at DESC NULLS LAST);

-- Quarantine marker lives in jobs.content_quality ('invalid_identity')
CREATE INDEX IF NOT EXISTS idx_jobs_invalid_identity
    ON jobs (content_quality)
    WHERE content_quality = 'invalid_identity';

-- Clear poisoned generic Indeed canonical keys (repair fills proper keys in Python)
UPDATE jobs
SET
    duplicate_of_job_id = NULL,
    content_quality = CASE
        WHEN source = 'indeed'
             AND (
                url = 'https://de.indeed.com/viewjob'
                OR apply_url = 'https://de.indeed.com/viewjob'
                OR canonical_key = 'url|https://de.indeed.com/viewjob'
             )
             AND (external_id IS NULL OR external_id = '')
        THEN 'invalid_identity'
        ELSE content_quality
    END,
    canonical_key = CASE
        WHEN canonical_key = 'url|https://de.indeed.com/viewjob'
        THEN NULL
        ELSE canonical_key
    END
WHERE canonical_key = 'url|https://de.indeed.com/viewjob'
   OR (
        source = 'indeed'
        AND url = 'https://de.indeed.com/viewjob'
        AND (external_id IS NULL OR external_id = '')
      );

-- Disable Workable targets that are job-token hashes, not account slugs
UPDATE ats_targets
SET
    enabled = false,
    status = 'invalid_slug',
    updated_at = now()
WHERE provider = 'workable'
  AND (
        slug ~ '^[0-9a-f]{8,}$'
     OR base_url ~ '/j/[0-9a-f]+'
  );
