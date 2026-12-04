-- Registry of ATS boards / career sites to poll

CREATE TABLE IF NOT EXISTS ats_targets (
    id BIGSERIAL PRIMARY KEY,
    provider TEXT NOT NULL,
    slug TEXT,
    base_url TEXT NOT NULL,
    company TEXT,
    domain TEXT,
    discovered_by TEXT NOT NULL DEFAULT 'seed',
    enabled BOOLEAN NOT NULL DEFAULT true,
    last_polled_at TIMESTAMPTZ,
    last_success_at TIMESTAMPTZ,
    next_poll_at TIMESTAMPTZ,
    etag TEXT,
    status TEXT NOT NULL DEFAULT 'ok',
    consecutive_errors INTEGER NOT NULL DEFAULT 0,
    meta JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (provider, base_url)
);

CREATE INDEX IF NOT EXISTS idx_ats_targets_poll
    ON ats_targets (enabled, next_poll_at NULLS FIRST, last_polled_at NULLS FIRST);

CREATE INDEX IF NOT EXISTS idx_ats_targets_provider
    ON ats_targets (provider);

CREATE TABLE IF NOT EXISTS discovery_company_queue (
    id BIGSERIAL PRIMARY KEY,
    company TEXT NOT NULL,
    normalized_company TEXT NOT NULL UNIQUE,
    priority INTEGER NOT NULL DEFAULT 100,
    last_queried_at TIMESTAMPTZ,
    discovered_ats BOOLEAN NOT NULL DEFAULT false,
    meta JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS discovery_runs (
    id BIGSERIAL PRIMARY KEY,
    started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    finished_at TIMESTAMPTZ,
    status TEXT NOT NULL DEFAULT 'running',
    queries INTEGER NOT NULL DEFAULT 0,
    targets_found INTEGER NOT NULL DEFAULT 0,
    jobs_found INTEGER NOT NULL DEFAULT 0,
    error TEXT,
    meta JSONB NOT NULL DEFAULT '{}'::jsonb
);
