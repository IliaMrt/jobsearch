-- Per-run funnel metrics by source

CREATE TABLE IF NOT EXISTS source_metrics (
    id BIGSERIAL PRIMARY KEY,
    run_id BIGINT REFERENCES runs (id) ON DELETE SET NULL,
    source TEXT NOT NULL,
    fetched INTEGER NOT NULL DEFAULT 0,
    prefilter_kept INTEGER NOT NULL DEFAULT 0,
    prefilter_dropped INTEGER NOT NULL DEFAULT 0,
    new_jobs INTEGER NOT NULL DEFAULT 0,
    canonical_duplicates INTEGER NOT NULL DEFAULT 0,
    rule_kept INTEGER NOT NULL DEFAULT 0,
    ai_high INTEGER NOT NULL DEFAULT 0,
    ai_recall INTEGER NOT NULL DEFAULT 0,
    ai_apply INTEGER NOT NULL DEFAULT 0,
    ai_stretch INTEGER NOT NULL DEFAULT 0,
    notified INTEGER NOT NULL DEFAULT 0,
    applied INTEGER NOT NULL DEFAULT 0,
    skipped INTEGER NOT NULL DEFAULT 0,
    errors INTEGER NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_source_metrics_run ON source_metrics (run_id);
CREATE INDEX IF NOT EXISTS idx_source_metrics_source_created
    ON source_metrics (source, created_at DESC);
