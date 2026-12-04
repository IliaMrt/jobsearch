-- CRM-lite: per-job status + append-only notes

CREATE TABLE IF NOT EXISTS job_actions (
    job_id TEXT PRIMARY KEY REFERENCES jobs (id) ON DELETE CASCADE,
    status TEXT CHECK (status IS NULL OR status IN ('applied', 'skipped', 'maybe')),
    status_at TIMESTAMPTZ,
    notes JSONB NOT NULL DEFAULT '[]'::jsonb,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_job_actions_status
    ON job_actions (status)
    WHERE status IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_job_actions_status_at
    ON job_actions (status_at DESC NULLS LAST)
    WHERE status IS NOT NULL;
