#!/usr/bin/env node
import {
  openSync,
  closeSync,
  unlinkSync,
  readFileSync,
  constants,
  writeFileSync,
  existsSync,
  mkdirSync,
} from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { config as loadDotenv } from "dotenv";
import type pg from "pg";
import { loadConfig } from "../shared/io.js";
import { runCollect } from "../collect/orchestrator.js";
import { runFilter } from "../filter/score.js";
import { runAiReview } from "../ai/review.js";
import { runAvailability } from "../availability/index.js";
import { runNotify } from "../telegram/notify.js";
import { discoverFromBrave } from "../discovery/brave.js";
import {
  getPool,
  closePool,
  tryAdvisoryLock,
  advisoryUnlock,
  startRun,
  finishRun,
  upsertJobs,
  linkDuplicateJobs,
} from "../db/index.js";

loadDotenv();

const QUIET_HOURS = new Set([22, 23, 0, 1, 2, 3, 4, 5, 6]);
const LOCK_PATH = join("output", ".hourly.lock");
const BRAVE_DAY_MARKER = join("output", ".brave_discovery_day");

function inQuietHours(): boolean {
  return QUIET_HOURS.has(new Date().getHours());
}

function pidAlive(pid: number): boolean {
  if (!Number.isFinite(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** Exclusive file lock with stale-PID recovery (no flock dependency). */
function tryFileLock(path: string): (() => void) | null {
  mkdirSync(join(path, ".."), { recursive: true });

  const release = () => {
    try {
      if (existsSync(path)) unlinkSync(path);
    } catch {
      /* ignore */
    }
  };

  try {
    const fd = openSync(path, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL);
    writeFileSync(fd, String(process.pid));
    closeSync(fd);
    return release;
  } catch (e: unknown) {
    if (!(e && typeof e === "object" && "code" in e && e.code === "EEXIST")) {
      throw e;
    }
    try {
      const prev = Number(readFileSync(path, "utf8").trim());
      if (!pidAlive(prev)) {
        unlinkSync(path);
        const fd = openSync(
          path,
          constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL,
        );
        writeFileSync(fd, String(process.pid));
        closeSync(fd);
        return release;
      }
    } catch {
      return null;
    }
    return null;
  }
}

function parseSources(cfg: ReturnType<typeof loadConfig>): Set<string> | null {
  const raw = cfg.hourly?.sources?.trim();
  if (!raw) return null;
  return new Set(raw.split(",").map((s: string) => s.trim()).filter(Boolean));
}

function utcDay(): string {
  return new Date().toISOString().slice(0, 10);
}

function braveAlreadyRanToday(): boolean {
  try {
    return readFileSync(BRAVE_DAY_MARKER, "utf8").trim() === utcDay();
  } catch {
    return false;
  }
}

function markBraveRanToday(): void {
  mkdirSync("output", { recursive: true });
  writeFileSync(BRAVE_DAY_MARKER, utcDay());
}

async function runBraveDiscovery(
  lockClient: pg.PoolClient,
  configPath: string,
  scheduled: boolean,
): Promise<Record<string, unknown>> {
  const cfg = loadConfig(configPath);
  const bc = cfg.discovery?.brave ?? {};
  if (bc.enabled === false) {
    return { status: "disabled" };
  }
  if (!(process.env.BRAVE_API_KEY ?? "").trim()) {
    return { status: "disabled_no_key" };
  }
  if (scheduled && braveAlreadyRanToday()) {
    return { status: "skipped_once_per_day" };
  }

  const result = await discoverFromBrave(lockClient, cfg);
  const jobs = (result.jobs as unknown[]) ?? [];
  if (Array.isArray(jobs) && jobs.length) {
    const n = await upsertJobs(lockClient, jobs as never[], {
      updateSourceRaw: true,
    });
    const linked = await linkDuplicateJobs(lockClient);
    result.upserted = n;
    result.duplicates_linked = linked;
  }
  if (result.status === "ok" || result.status === "partial") {
    markBraveRanToday();
  }
  console.log(
    `[discovery:brave] ${JSON.stringify({
      status: result.status,
      queries: result.queries,
      targets_found: result.targets_found,
      jobs_found: result.jobs_found,
      upserted: result.upserted ?? 0,
    })}`,
  );
  return result;
}

async function main(): Promise<number> {
  const { values } = parseArgs({
    options: {
      config: { type: "string", default: "config.yaml" },
      scheduled: { type: "boolean", default: false },
    },
  });

  const configPath = values.config!;

  if (values.scheduled && inQuietHours()) {
    console.log("[hourly] quiet hours — skip");
    return 0;
  }

  const releaseFile = tryFileLock(LOCK_PATH);
  if (!releaseFile) {
    console.log("[hourly] file lock busy — skip");
    return 0;
  }

  let lockClient: pg.PoolClient | null = null;
  let runId: number | null = null;
  let advisoryHeld = false;

  try {
    if (process.env.DATABASE_URL) {
      lockClient = await getPool().connect();
      advisoryHeld = await tryAdvisoryLock(lockClient);
      if (!advisoryHeld) {
        console.log("[hourly] advisory lock busy — skip");
        return 0;
      }
      runId = await startRun(lockClient, { kind: "hourly" });
    }

    // Discovery before collect so new ats_targets are scraped in this run.
    let discovery: Record<string, unknown> = { status: "skipped" };
    if (lockClient) {
      discovery = await runBraveDiscovery(
        lockClient,
        configPath,
        Boolean(values.scheduled),
      );
    }

    const cfg = loadConfig(configPath);
    const only = parseSources(cfg);

    const { jobs } = await runCollect(configPath, { onlySources: only });
    const filterResult = await runFilter(configPath);
    const passed = filterResult.evaluated.filter((j) => !j.rejected).length;
    const availability = await runAvailability(configPath);

    if (cfg.ai_review?.enabled !== false) {
      await runAiReview(configPath);
    }

    let notified = 0;
    if (cfg.telegram?.enabled !== false && process.env.DATABASE_URL) {
      notified = await runNotify(configPath);
    }

    if (runId != null && lockClient) {
      await finishRun(lockClient, runId, {
        status: "ok",
        collected: jobs.length,
        filtered: passed,
        notified: notified || undefined,
        meta: {
          discovery_status: discovery.status,
          availability_checked:
            availability && typeof availability === "object"
              ? (availability as { checked?: number }).checked
              : undefined,
        },
      });
    }

    return 0;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (runId != null && lockClient) {
      await finishRun(lockClient, runId, { status: "error", error: msg });
    }
    throw err;
  } finally {
    releaseFile();
    if (lockClient) {
      try {
        if (advisoryHeld) await advisoryUnlock(lockClient);
      } catch {
        /* ignore unlock errors */
      }
      lockClient.release();
    }
    await closePool().catch(() => undefined);
  }
}

main()
  .then((code) => process.exit(code))
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
