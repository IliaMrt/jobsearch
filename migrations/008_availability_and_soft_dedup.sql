-- Availability (open/closed) + soft company+title key for cross-source dedup

ALTER TABLE jobs
    ADD COLUMN IF NOT EXISTS availability_status TEXT,
    ADD COLUMN IF NOT EXISTS availability_checked_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS soft_key TEXT;

CREATE INDEX IF NOT EXISTS idx_jobs_availability
    ON jobs (availability_status)
    WHERE availability_status IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_jobs_soft_key
    ON jobs (soft_key)
    WHERE soft_key IS NOT NULL AND soft_key <> '';
