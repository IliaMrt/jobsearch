-- JobSearch state: jobs, filter, AI cache, Telegram notifications, runs

CREATE TABLE IF NOT EXISTS schema_migrations (
    version TEXT PRIMARY KEY,
    applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS jobs (
    id TEXT PRIMARY KEY,
    source TEXT,
    title TEXT,
    company TEXT,
    location TEXT,
    url TEXT,
    description TEXT,
    date_posted TEXT,
    raw JSONB NOT NULL DEFAULT '{}'::jsonb,
    first_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_jobs_last_seen ON jobs (last_seen_at DESC);
CREATE INDEX IF NOT EXISTS idx_jobs_source ON jobs (source);

CREATE TABLE IF NOT EXISTS filter_results (
    job_id TEXT PRIMARY KEY REFERENCES jobs (id) ON DELETE CASCADE,
    rejected BOOLEAN NOT NULL DEFAULT false,
    score INTEGER NOT NULL DEFAULT 0,
    work_track TEXT,
    reasons JSONB NOT NULL DEFAULT '[]'::jsonb,
    soft_flags JSONB NOT NULL DEFAULT '[]'::jsonb,
    payload JSONB NOT NULL DEFAULT '{}'::jsonb,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_filter_score ON filter_results (score DESC)
    WHERE rejected = false;

CREATE TABLE IF NOT EXISTS ai_reviews (
    job_id TEXT PRIMARY KEY REFERENCES jobs (id) ON DELETE CASCADE,
    verdict TEXT NOT NULL,
    score INTEGER,
    risk_flags JSONB NOT NULL DEFAULT '[]'::jsonb,
    blockers JSONB NOT NULL DEFAULT '[]'::jsonb,
    pros JSONB NOT NULL DEFAULT '[]'::jsonb,
    summary_de TEXT,
    stack_fit TEXT,
    remote_fit TEXT,
    language_fit TEXT,
    level_fit TEXT,
    model TEXT NOT NULL,
    prompt_version INTEGER NOT NULL DEFAULT 1,
    usage JSONB NOT NULL DEFAULT '{}'::jsonb,
    raw JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_ai_verdict ON ai_reviews (verdict);

CREATE TABLE IF NOT EXISTS notifications (
    job_id TEXT NOT NULL REFERENCES jobs (id) ON DELETE CASCADE,
    channel TEXT NOT NULL DEFAULT 'telegram',
    message_id TEXT,
    sent_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (job_id, channel)
);

CREATE TABLE IF NOT EXISTS runs (
    id BIGSERIAL PRIMARY KEY,
    started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    finished_at TIMESTAMPTZ,
    status TEXT NOT NULL DEFAULT 'running',
    collected INTEGER,
    filtered INTEGER,
    ai_new INTEGER,
    notified INTEGER,
    error TEXT,
    meta JSONB NOT NULL DEFAULT '{}'::jsonb
);
