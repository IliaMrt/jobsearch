-- Run diagnostics: collect/filter/AI/TG/system events for health visibility

CREATE TABLE IF NOT EXISTS run_events (
    id BIGSERIAL PRIMARY KEY,
    run_id BIGINT REFERENCES runs (id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    level TEXT NOT NULL CHECK (level IN ('info', 'warning', 'error')),
    source TEXT NOT NULL DEFAULT 'system',
    code TEXT,
    message TEXT,
    meta JSONB NOT NULL DEFAULT '{}'::jsonb
);

CREATE INDEX IF NOT EXISTS idx_run_events_created
    ON run_events (created_at DESC);

CREATE INDEX IF NOT EXISTS idx_run_events_level_created
    ON run_events (level, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_run_events_run_id
    ON run_events (run_id);
