-- CRM status movement history (timeline on the web job card)

ALTER TABLE job_actions
    ADD COLUMN IF NOT EXISTS status_history JSONB NOT NULL DEFAULT '[]'::jsonb;

-- Seed from current status_at when history is still empty
UPDATE job_actions
SET status_history = jsonb_build_array(
    jsonb_build_object(
        'ts', to_char(COALESCE(status_at, updated_at, now()) AT TIME ZONE 'UTC',
            'YYYY-MM-DD"T"HH24:MI:SS"+00:00"'),
        'status', status,
        'source', 'backfill'
    )
)
WHERE (status_history IS NULL OR status_history = '[]'::jsonb)
  AND status IS NOT NULL;
