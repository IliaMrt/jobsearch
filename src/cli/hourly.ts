#!/usr/bin/env node
import {
  openSync,
  closeSync,
  unlinkSync,
  constants,
  writeFileSync,
  existsSync,
  mkdirSync,
} from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { config as loadDotenv } from "dotenv";
import { loadConfig } from "../shared/io.js";
import { runCollect } from "../collect/orchestrator.js";
import { runFilter } from "../filter/score.js";
import { runAiReview } from "../ai/review.js";
import { runAvailability } from "../availability/index.js";
import { runNotify } from "../telegram/notify.js";
import {
  withClient,
  tryAdvisoryLock,
  advisoryUnlock,
  startRun,
  finishRun,
} from "../db/index.js";

loadDotenv();

const QUIET_HOURS = new Set([22, 23, 0, 1, 2, 3, 4, 5, 6]);
const LOCK_PATH = join("output", ".hourly.lock");

function inQuietHours(): boolean {
  return QUIET_HOURS.has(new Date().getHours());
}

function tryFileLock(path: string): (() => void) | null {
  try {
    mkdirSync(join(path, ".."), { recursive: true });
    const fd = openSync(path, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL);
    writeFileSync(fd, String(process.pid));
    closeSync(fd);
    return () => {
      try {
        if (existsSync(path)) unlinkSync(path);
      } catch {
        /* ignore */
      }
    };
  } catch (e: unknown) {
    if (e && typeof e === "object" && "code" in e && e.code === "EEXIST") return null;
    throw e;
  }
}

function parseSources(cfg: ReturnType<typeof loadConfig>): Set<string> | null {
  const raw = cfg.hourly?.sources?.trim();
  if (!raw) return null;
  return new Set(raw.split(",").map((s: string) => s.trim()).filter(Boolean));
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

  let runId: number | null = null;
  let advisoryHeld = false;

  try {
    if (process.env.DATABASE_URL) {
      advisoryHeld = await withClient(async (client) => {
        const ok = await tryAdvisoryLock(client);
        if (!ok) return false;
        runId = await startRun(client, { kind: "hourly" });
        return true;
      });
      if (!advisoryHeld) {
        console.log("[hourly] advisory lock busy — skip");
        return 0;
      }
    }

    const cfg = loadConfig(configPath);
    const only = parseSources(cfg);

    const { jobs } = await runCollect(configPath, { onlySources: only });
    await runFilter(configPath);
    await runAvailability(configPath);

    if (cfg.ai_review?.enabled !== false) {
      await runAiReview(configPath);
    }
    if (cfg.telegram?.enabled !== false && process.env.DATABASE_URL) {
      await runNotify(configPath);
    }

    if (runId != null && process.env.DATABASE_URL) {
      await withClient((client) =>
        finishRun(client, runId!, {
          status: "ok",
          collected: jobs.length,
        }),
      );
    }

    return 0;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (runId != null && process.env.DATABASE_URL) {
      await withClient((client) =>
        finishRun(client, runId!, { status: "error", error: msg }),
      );
    }
    throw err;
  } finally {
    releaseFile();
    if (advisoryHeld && process.env.DATABASE_URL) {
      await withClient((client) => advisoryUnlock(client));
    }
  }
}

main()
  .then((code) => process.exit(code))
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });