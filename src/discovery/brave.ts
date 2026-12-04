import type pg from "pg";
import type { AppConfig } from "../types.js";
import { norm } from "../shared/textnorm.js";
import { detectAts, type AtsRef } from "./providers.js";
import { parseJobpostingHtml } from "./jsonld.js";
import { normalizeRow } from "../sources/common.js";
import { sleep } from "../shared/io.js";

const BRAVE_URL = "https://api.search.brave.com/res/v1/web/search";
const USER_AGENT = "JobSearchBot/1.0 (personal job discovery)";

const DEFAULT_QUERIES = [
  "site:jobs.personio.de Node.js OR TypeScript Germany",
  "site:boards.greenhouse.io Node.js OR TypeScript Germany remote",
  "site:jobs.lever.co Node.js OR TypeScript Germany",
  "site:apply.workable.com Node.js OR TypeScript Germany",
];

const SKIP_HOSTS = [
  "linkedin.",
  "indeed.",
  "glassdoor.",
  "xing.",
  "facebook.",
  "twitter.",
  "x.com",
];

async function braveSearch(
  query: string,
  apiKey: string,
  count: number,
): Promise<{ title: string; url: string; description: string }[]> {
  const u = new URL(BRAVE_URL);
  u.searchParams.set("q", query);
  u.searchParams.set("count", String(Math.max(1, Math.min(count, 20))));
  u.searchParams.set("country", "DE");
  u.searchParams.set("safesearch", "off");
  const r = await fetch(u, {
    headers: {
      Accept: "application/json",
      "X-Subscription-Token": apiKey,
    },
    signal: AbortSignal.timeout(20_000),
  });
  if (r.status === 429) throw new Error("brave 429");
  if (!r.ok) throw new Error(`brave HTTP ${r.status}`);
  const data = (await r.json()) as {
    web?: { results?: { title?: string; url?: string; description?: string }[] };
  };
  return (data.web?.results ?? [])
    .filter((x) => x.url)
    .map((x) => ({
      title: x.title ?? "",
      url: x.url!,
      description: x.description ?? "",
    }));
}

async function upsertTarget(
  client: pg.PoolClient,
  ref: AtsRef,
  company: string | null,
  discoveredBy: string,
  meta: Record<string, unknown>,
): Promise<boolean> {
  const { rows } = await client.query<{ inserted: boolean }>(
    `INSERT INTO ats_targets (provider, slug, base_url, company, domain, discovered_by, meta)
     VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)
     ON CONFLICT (provider, base_url) DO UPDATE SET
       company = COALESCE(NULLIF(ats_targets.company, ''), EXCLUDED.company),
       domain = COALESCE(NULLIF(ats_targets.domain, ''), EXCLUDED.domain),
       updated_at = now()
     RETURNING (xmax = 0) AS inserted`,
    [
      ref.provider,
      ref.slug,
      ref.base_url,
      company?.trim() || null,
      ref.domain,
      discoveredBy,
      JSON.stringify(meta),
    ],
  );
  return Boolean(rows[0]?.inserted);
}

function pickQueries(cfg: Record<string, unknown>, limit: number): string[] {
  const general = (cfg.queries as string[] | undefined) ?? DEFAULT_QUERIES;
  if (general.length <= limit) return general;
  const day = new Date().getUTCDate();
  const start = (day * limit) % general.length;
  return Array.from({ length: limit }, (_, i) => general[(start + i) % general.length]!);
}

export async function discoverFromBrave(
  client: pg.PoolClient,
  cfg: AppConfig,
): Promise<Record<string, unknown>> {
  const bc = cfg.discovery?.brave ?? {};
  const result: Record<string, unknown> = {
    status: "skipped",
    queries: 0,
    targets_found: 0,
    jobs_found: 0,
    jobs: [] as unknown[],
    errors: [] as string[],
  };

  const apiKey = (process.env.BRAVE_API_KEY ?? "").trim();
  if (bc.enabled === false) {
    result.reason = "disabled";
    return result;
  }
  if (!apiKey) {
    result.status = "disabled_no_key";
    result.reason = "BRAVE_API_KEY not set";
    return result;
  }

  const pause = Number(bc.pause_sec ?? 1.2);
  const count = Number(bc.count ?? 10);
  const maxPages = Number(bc.max_job_pages ?? 10);
  const maxQueries = Number(bc.max_queries ?? 12);
  const queries = pickQueries(bc as Record<string, unknown>, maxQueries);

  const seen = new Set<string>();
  const pageCandidates: [string, string][] = [];
  let newTargets = 0;

  for (const query of queries) {
    result.queries = Number(result.queries) + 1;
    try {
      const hits = await braveSearch(query, apiKey, count);
      for (const h of hits) {
        if (seen.has(h.url)) continue;
        seen.add(h.url);
        const ref = detectAts(h.url);
        if (ref) {
          if (await upsertTarget(client, ref, null, "brave", { query, title: h.title.slice(0, 200) })) {
            newTargets += 1;
          }
        } else {
          const host = new URL(h.url).hostname;
          if (!SKIP_HOSTS.some((s) => host.includes(s))) {
            pageCandidates.push([h.url, query]);
          }
        }
      }
    } catch (err) {
      (result.errors as string[]).push(
        err instanceof Error ? err.message : String(err),
      );
    }
    if (pause > 0) await sleep(pause * 1000);
  }

  const jobs: ReturnType<typeof normalizeRow>[] = [];
  for (const [url, query] of pageCandidates.slice(0, maxPages)) {
    try {
      const r = await fetch(url, {
        headers: { "User-Agent": USER_AGENT },
        signal: AbortSignal.timeout(20_000),
      });
      if (!r.ok) continue;
      const html = await r.text();
      for (const p of parseJobpostingHtml(html)) {
        const blob = norm(`${p.title} ${p.description}`);
        if (!blob.includes("node") && !blob.includes("typescript")) continue;
        jobs.push(
          normalizeRow(
            { ...p, url: p.url || url },
            "brave_jsonld",
          ),
        );
      }
    } catch {
      /* skip page */
    }
    await sleep(500);
  }

  result.status = (result.errors as string[]).length ? "partial" : "ok";
  result.targets_found = newTargets;
  result.jobs_found = jobs.length;
  result.jobs = jobs;
  return result;
}