# JobSearch TS

**Turn noisy job boards into a ranked shortlist for remote Node/TypeScript backend roles in Germany / EU** — rules first, optional LLM second.

TypeScript pipeline: public APIs → Postgres (canonical store) → deterministic filter/score → availability checks → optional OpenRouter review → Telegram + local CRM kanban. Portfolio-oriented: ESM, strict TS, config-driven, no framework stack.

[![CI](https://github.com/IliaMrt/jobsearch/actions/workflows/ci.yml/badge.svg)](https://github.com/IliaMrt/jobsearch/actions/workflows/ci.yml)

## Why it exists

Job search for a **mid-level Node/TS backend** profile is noisy: wrong stack, office-only, senior-only, EN-first, freelance. Manual scanning does not scale. This pipeline:

1. Pulls candidates from several APIs / ATS boards into one schema
2. Dedups by `canonical_key` and soft identity (`soft_key` + description fingerprint)
3. Drops clear mismatches with transparent reasons, then scores fit
4. Optionally probes URLs for closed postings and asks a cheap model for `apply` / `stretch` / `skip`
5. Notifies via Telegram (inline CRM buttons) and exposes a localhost kanban

You keep control: thresholds live in `config.yaml`, not buried in prompts.

## Demo

Sample run (Remotive + Jobicy only) and committed artifacts:

| Artifact | What you see |
|----------|----------------|
| [docs/demo/terminal.txt](docs/demo/terminal.txt) | CLI collect + filter summary |
| [docs/demo/report.md](docs/demo/report.md) | Human-readable shortlist report |
| [docs/demo/shortlist.json](docs/demo/shortlist.json) | Ranked remote shortlist (trimmed) |

Screenshots:

| | |
|--|--|
| ![Collect](docs/screenshots/01-collect.svg) | ![Filter](docs/screenshots/02-filter.svg) |
| ![Report](docs/screenshots/03-report.svg) | ![Architecture](docs/screenshots/04-architecture.svg) |

Reproduce locally (no API key needed for collect/filter):

```bash
npm install
npm start -- --sources remotive,jobicy
# open output/report.md
```

Optional AI pass:

```bash
cp .env.example .env   # set OPENROUTER_API_KEY
npm start -- --skip-collect --ai
```

## Architecture

```mermaid
flowchart LR
  subgraph Sources
    A[Arbeitnow / Jobsuche]
    B[Remotive / Jobicy]
    C[GermanTechJobs]
    D[ATS adapters]
    E[Brave discovery]
  end
  Sources --> N[Normalize + identity keys]
  N --> PG[(Postgres jobs)]
  PG --> F[Rule filter + score]
  F --> AV[URL availability]
  AV --> AI[OpenRouter queue]
  AI --> TG[Telegram notify]
  AI --> CRM[Local CRM kanban]
  PG -.-> JSONL[JSONL debug artifacts]
```

**Canon:** Postgres (`jobs`, `filter_results`, `ai_reviews`, `notifications`, `job_actions`, `ats_targets`, `runs`).  
**Debug:** `output/*.jsonl` / `report.md` for local inspection without a DB UI.

```
APIs / ATS / Brave ──► normalize + identity ──► Postgres
                                                  │
                          ┌───────────────────────┼───────────────────────┐
                          ▼                       ▼                       ▼
                   filter + score           availability           AI queue
                          │                       │                       │
                          └───────────┬───────────┴───────────┬───────────┘
                                      ▼                       ▼
                               Telegram CRM              web kanban
```

## Requirements

- Node.js **20+** (CI uses 22)
- Network access to the job APIs
- Optional: Postgres (`DATABASE_URL`) for dedup, AI queue, CRM, hourly locks
- Optional: `OPENROUTER_API_KEY`, Telegram bot, `BRAVE_API_KEY`

## Setup

```bash
git clone https://github.com/IliaMrt/jobsearch.git
cd jobsearch
npm install
cp .env.example .env
# Public config/profile are fictional. For a real search, copy to
# config.local.yaml / profile.local.md (gitignored) and point --config at them.
npm run migrate   # when using Postgres
```

### Environment variables

Copy [`.env.example`](.env.example). Never commit a real `.env`.

| Variable | Required | Description |
|----------|----------|-------------|
| `OPENROUTER_API_KEY` | Only for AI review | Key from [openrouter.ai/keys](https://openrouter.ai/keys) |
| `DATABASE_URL` | Optional (needed for hourly/CRM/notify) | Postgres URL, e.g. `postgresql://…/jobsearch_ts` |
| `TELEGRAM_BOT_TOKEN` / `ADMIN_NAME` | Optional | Notify + bot |
| `BRAVE_API_KEY` | Optional | ATS discovery when `discovery.brave.enabled: true` |
| `JOBSEARCH_WEB_PORT` | Optional | Web kanban port (default `8787`) |

## Usage

```bash
npm start
npm start -- --skip-collect
npm start -- --merge --sources arbeitnow,jobsuche,remotive,jobicy
npm start -- --ai
npm start -- --ai-only
npm start -- --notify          # Telegram (needs DATABASE_URL + bot config)
npm run migrate               # apply SQL migrations
npm run hourly -- --scheduled # timer-friendly full pipeline + locks
npm run web                   # CRM kanban on 127.0.0.1 (no auth — localhost only)
npm run bot                   # Telegram control bot
```

| Flag | Meaning |
|------|---------|
| `--config <path>` | Config file (default `config.yaml`) |
| `--skip-collect` | Reuse `output/raw_jobs.jsonl` |
| `--merge` | Union new results with existing raw file (by id; longer description wins) |
| `--sources a,b,…` | Collect only listed sources |
| `--ai` | Run OpenRouter review after filter |
| `--ai-only` | AI review only on `filtered_jobs.jsonl` |
| `--notify` | Telegram notify after AI (needs DB) |

Exit code `2` means collect was incomplete / rate-limited (see `output/collect_stats.json`).

### Hourly pipeline

`npm run hourly` (used by systemd timers):

1. File lock + Postgres advisory lock (**one connection** held for the whole run)
2. Optional Brave discovery (if enabled + API key; once per UTC day when `--scheduled`)
3. Collect → filter → availability URL probes → AI → Telegram notify
4. `runs` row updated with counts

## Output

| File / store | Content |
|--------------|---------|
| Postgres `jobs` / `filter_results` / … | Canonical pipeline state |
| `output/raw_jobs.jsonl` | Normalized jobs (debug) |
| `output/filtered_jobs.jsonl` | Passed rules, with scores and reasons |
| `output/shortlist.json` | Remote shortlist (or AI-kept jobs if `--ai`) |
| `output/hybrid_shortlist.json` | Hybrid within `geo.hybrid_radius_km` |
| `output/offline_shortlist.json` | Office / non-remote within `geo.offline_radius_km` |
| `output/report.md` | Human-readable summary |
| `output/ai_shortlist.json` | AI apply / stretch lists |

## Project layout

```
src/
  cli/              pipeline, hourly, migrate
  collect/          multi-source orchestrator
  sources/          Arbeitnow, Jobsuche, Remotive, Jobicy, GermanTechJobs, ATS/*
  discovery/        Brave Search + JSON-LD JobPosting parse
  identity/         URL canonicalize, soft_key, fingerprints
  filter/           rules + scoring
  availability/     HEAD/GET probes for open/closed postings
  ai/               OpenRouter review
  db/               pg pool, upserts, CRM, runs, migrations helpers
  telegram/         notify + control bot
  web/              localhost CRM kanban (API + static UI)
  shared/           io, geo, textnorm, rate-limit
migrations/         SQL 001…011
deploy/systemd/     optional units/timers
config.yaml         Search profile + thresholds (example data)
profile.md          Short candidate brief for the LLM
```

## Tests & CI

```bash
npm run typecheck
npm test
```

GitHub Actions runs typecheck + tests on push and pull requests (see [.github/workflows/ci.yml](.github/workflows/ci.yml)).

## Design notes

- **Config over code** for keywords, weights, and radii — tune without touching TypeScript.
- **Rules first, LLM second** — cheap deterministic pass; AI only on survivors.
- **Public APIs only** — no LinkedIn scraping, so the example stays runnable and ToS-friendly.
- **Anonymized defaults** — `config.yaml` / `profile.md` use a clearly fictional candidate. Keep a real search profile in gitignored `config.local.yaml` / `profile.local.md` (or a private fork).
- **Local CRM** — `npm run web` binds to loopback and has **no authentication**; do not expose it on a public interface.

## License

MIT
