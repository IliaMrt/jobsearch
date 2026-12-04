#!/usr/bin/env node
/**
 * CLI: collect → filter/score → optional AI review → optional notify.
 */

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { config as loadDotenv } from "dotenv";
import { loadConfig } from "../shared/io.js";
import { runCollect } from "../collect/orchestrator.js";
import { runFilter } from "../filter/score.js";
import { runAiReview } from "../ai/review.js";
import { runNotify } from "../telegram/notify.js";

loadDotenv();

async function main(): Promise<number> {
  const { values } = parseArgs({
    options: {
      config: { type: "string", default: "config.yaml" },
      "skip-collect": { type: "boolean", default: false },
      merge: { type: "boolean", default: false },
      sources: { type: "string", default: "" },
      ai: { type: "boolean", default: false },
      "ai-only": { type: "boolean", default: false },
      notify: { type: "boolean", default: false },
      help: { type: "boolean", short: "h", default: false },
    },
    allowPositionals: false,
  });

  if (values.help) {
    console.log(`JobSearch TS pipeline

Options:
  --config <path>     Config file (default: config.yaml)
  --skip-collect      Reuse raw_jobs.jsonl; only filter (+ optional stages)
  --merge             Union collect with existing raw_jobs.jsonl
  --sources <list>    Comma-separated collect sources
  --ai                OpenRouter AI review after filter
  --ai-only           Only AI review
  --notify            Telegram notify after AI (needs DB)
  -h, --help
`);
    return 0;
  }

  const configPath = values.config!;

  if (values["ai-only"]) {
    await runAiReview(configPath);
    return 0;
  }

  if (!values["skip-collect"]) {
    let only: Set<string> | null = null;
    const src = values.sources?.trim() ?? "";
    if (src) {
      only = new Set(src.split(",").map((s) => s.trim()).filter(Boolean));
    }
    await runCollect(configPath, {
      merge: values.merge ? true : null,
      onlySources: only,
    });
  }

  await runFilter(configPath);

  if (values.ai) await runAiReview(configPath);
  if (values.notify) await runNotify(configPath);

  const cfg = loadConfig(configPath);
  const statsPath = join(cfg.output.dir, cfg.output.collect_stats ?? "collect_stats.json");
  if (existsSync(statsPath) && !values["skip-collect"]) {
    const stats = JSON.parse(readFileSync(statsPath, "utf8")) as {
      incomplete?: boolean;
      rate_limit_events?: unknown[];
    };
    if (stats.incomplete || (stats.rate_limit_events?.length ?? 0) > 0) {
      console.error(`exit=2 (incomplete collect, see ${statsPath})`);
      return 2;
    }
  }
  return 0;
}

main()
  .then((code) => process.exit(code))
  .catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  });