import type pg from "pg";
import type { AppConfig, Job } from "../../types.js";
import type { CollectStats } from "../../shared/rate-limit.js";
import { normalizeRow } from "../common.js";
import { withClient } from "../../db/index.js";
import * as ashby from "./ashby.js";
import * as dvinci from "./dvinci.js";
import * as greenhouse from "./greenhouse.js";
import * as joinAts from "./join_ats.js";
import * as lever from "./lever.js";
import * as personio from "./personio.js";
import * as recruitee from "./recruitee.js";
import * as softgarden from "./softgarden.js";
import * as workable from "./workable.js";
import type { AtsTarget, PollResult } from "./base.js";

type AdapterFn = (target: AtsTarget) => Promise<PollResult>;

export const ADAPTERS: Record<string, AdapterFn> = {
  personio: personio.fetch,
  greenhouse: greenhouse.fetch,
  lever: lever.fetch,
  recruitee: recruitee.fetch,
  ashby: ashby.fetch,
  workable: workable.fetch,
  softgarden: softgarden.fetch,
  dvinci: dvinci.fetch,
  join: joinAts.fetch,
};

const STRONG =
  /software|developer|entwickl|programmier|backend|frontend|fullstack|devops|\bsre\b|\bapi\b|schnittstelle|integration[s]?(?:entwickl|engineer)|anwendungsentwickl|softwareingenieur|informatiker/i;
const WEAK =
  /engineer|engineering|ingenieur|development|\bit\b|integration|\bdata\b|daten|platform|plattform|product|produkt|cloud|architect|tech lead|technical|technik|machine learning|\bml\b|\bai\b|\bqa\b|test automation|security/i;
const EXCLUDE =
  /\bhr\b|human resources|personal(?:referent|sachbearbeit|berater|entwicklung)|recruit|talent acqui|people (?:&|and) culture|people partner|\bsales\b|vertrieb|account (?:executive|manager)|key account|business develop|accounting|accountant|buchhalt|bilanz|lohn|payroll|controller|warehouse|lager|logistik|\bsdr\b|\bbdr\b/i;
const ALWAYS_DROP =
  /sales engineer|sales development|business developer|vertriebs/i;

export function titlePrefilter(title: string): boolean {
  const t = String(title ?? "");
  if (!t.trim() || ALWAYS_DROP.test(t)) return false;
  if (STRONG.test(t)) return true;
  if (EXCLUDE.test(t)) return false;
  return WEAK.test(t);
}

interface DbTarget {
  id: number;
  provider: string;
  slug: string;
  base_url: string;
  company: string | null;
  etag: string | null;
  meta: Record<string, unknown>;
}

async function loadTargets(
  client: pg.PoolClient,
  cfg: AppConfig,
): Promise<DbTarget[]> {
  const ac = cfg.collect.ats ?? {};
  const limit = Number(ac.max_targets ?? 200);
  const providers = ac.providers;
  const { rows } = await client.query<DbTarget>(
  `SELECT id, provider, slug, base_url, company, etag, COALESCE(meta, '{}'::jsonb) AS meta
     FROM ats_targets
     WHERE enabled = true
       AND ($1::text[] IS NULL OR provider = ANY($1))
     ORDER BY last_polled_at NULLS FIRST, id
     LIMIT $2`,
    [providers?.length ? providers : null, limit],
  );
  return rows;
}

async function recordTarget(
  client: pg.PoolClient,
  target: DbTarget,
  ok: boolean,
  kept: number,
  res: PollResult | null,
  error: string | null,
  fetched: number,
): Promise<void> {
  const prevKept = Number((target.meta?.last_kept as number) ?? 0);
  const effectiveKept = res?.not_modified ? prevKept : kept;
  const delayHours = ok ? (effectiveKept > 0 ? 2 : 24) : Math.min(24, 2 ** Math.min((target as { consecutive_errors?: number }).consecutive_errors ?? 0, 5));
  await client.query(
    `UPDATE ats_targets SET
      last_polled_at = now(),
      last_success_at = CASE WHEN $2 THEN now() ELSE last_success_at END,
      next_poll_at = now() + ($3 || ' hours')::interval,
      etag = CASE WHEN $2 THEN COALESCE($4, etag) ELSE etag END,
      status = CASE WHEN $2 THEN 'ok' ELSE 'error' END,
      consecutive_errors = CASE WHEN $2 THEN 0 ELSE consecutive_errors + 1 END,
      meta = meta || $5::jsonb,
      updated_at = now()
     WHERE id = $1`,
    [
      target.id,
      ok,
      String(delayHours),
      res?.etag ?? null,
      JSON.stringify({
        last_kept: res?.not_modified ? prevKept : kept,
        last_fetched: fetched,
        last_error: error,
      }),
    ],
  );
}

async function collectAtsWithDb(
  client: pg.PoolClient,
  cfg: AppConfig,
  stats: CollectStats,
): Promise<Job[]> {
  const targets = await loadTargets(client, cfg);
  if (!targets.length) {
    stats.notes.push("ats: no enabled targets");
    return [];
  }

  const out: Job[] = [];
  const seen = new Set<string>();

  for (const target of targets) {
    const provider = String(target.provider);
    const fn = ADAPTERS[provider];
    if (!fn) {
      stats.notes.push(`ats: no adapter for ${provider}`);
      await recordTarget(client, target, false, 0, null, `no adapter`, 0);
      continue;
    }

    const at: AtsTarget = {
      slug: target.slug,
      base_url: target.base_url,
      company: target.company,
      provider,
      etag: target.etag,
      id: target.id,
      meta: target.meta,
    };

    let res: PollResult | null = null;
    let error: string | null = null;
    try {
      res = await fn(at);
    } catch (err) {
      error = err instanceof Error ? err.message : String(err);
    }

    if (error || !res) {
      await recordTarget(client, target, false, 0, null, error, 0);
      stats.addEvent(provider, target.slug, 1, error ?? "failed");
      continue;
    }

    if (res.not_modified) {
      await recordTarget(client, target, true, 0, res, null, 0);
      stats.addRun({
        source: provider,
        query: target.slug,
        rows: 0,
        not_modified: true,
      });
      continue;
    }

    let kept = 0;
    let dropped = 0;
    for (const raw of res.jobs) {
      if (!titlePrefilter(String(raw.title ?? ""))) {
        dropped += 1;
        continue;
      }
      const job = normalizeRow(
        { ...raw, company: raw.company ?? target.company ?? "" },
        provider,
      );
      if (!job.url || seen.has(job.id)) continue;
      seen.add(job.id);
      out.push(job);
      kept += 1;
    }

    await recordTarget(client, target, true, kept, res, null, res.jobs.length);
    stats.addRun({
      source: provider,
      query: target.slug,
      rows: kept,
      fetched: res.jobs.length,
      prefilter_kept: kept,
      prefilter_dropped: dropped,
    });
  }

  stats.notes.push(`ats: targets=${targets.length} jobs=${out.length}`);
  console.log(`[ats] targets=${targets.length} kept=${out.length}`);
  return out;
}

export async function collectAts(
  cfg: AppConfig,
  stats: CollectStats,
): Promise<Job[]> {
  const ac = cfg.collect.ats ?? {};
  if (ac.enabled === false) return [];
  if (!process.env.DATABASE_URL) return [];

  return withClient((client) => collectAtsWithDb(client, cfg, stats));
}