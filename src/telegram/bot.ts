#!/usr/bin/env node
import { spawn } from "node:child_process";
import { config as loadDotenv } from "dotenv";
import { loadConfig } from "../shared/io.js";
import { withClient } from "../db/index.js";
import { upsertJobActionStatus } from "../db/crm.js";

const TG_API = "https://api.telegram.org";

loadDotenv();

const CALLBACK_MAP: Record<string, string> = {
  a: "applied",
  s: "skipped",
  m: "maybe",
};

async function tg(
  token: string,
  method: string,
  body?: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const r = await fetch(`${TG_API}/bot${token}/${method}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(60_000),
  });
  const data = (await r.json()) as Record<string, unknown>;
  if (!data.ok) throw new Error(`Telegram ${method}: ${JSON.stringify(data)}`);
  return data;
}

function isAdmin(from: Record<string, unknown>, admin: string): boolean {
  if (/^-?\d+$/.test(admin)) return String(from.id) === admin;
  const want = admin.replace(/^@/, "").toLowerCase();
  return String(from.username ?? "").toLowerCase() === want;
}

function spawnHourly(): void {
  spawn("npm", ["run", "hourly"], {
    stdio: "inherit",
    detached: true,
  }).unref();
}

async function handleUpdate(
  token: string,
  admin: string,
  update: Record<string, unknown>,
): Promise<void> {
  const cb = update.callback_query as Record<string, unknown> | undefined;
  if (cb) {
    const from = (cb.from ?? {}) as Record<string, unknown>;
    if (!isAdmin(from, admin)) return;
    const data = String(cb.data ?? "");
    const m = /^([asm]):(.+)$/.exec(data);
    if (m) {
      const status = CALLBACK_MAP[m[1]!] ?? null;
      const jobId = m[2]!;
      if (!status) return;
      await withClient((client) => upsertJobActionStatus(client, jobId, status));
      await tg(token, "answerCallbackQuery", {
        callback_query_id: cb.id,
        text: `Marked: ${status}`,
      });
    }
    return;
  }

  const msg = update.message as Record<string, unknown> | undefined;
  if (!msg) return;
  const from = (msg.from ?? {}) as Record<string, unknown>;
  const chat = msg.chat as Record<string, unknown>;
  const chatId = chat.id;
  if (!isAdmin(from, admin)) return;

  const text = String(msg.text ?? "").trim();
  if (text === "/start") {
    await tg(token, "sendMessage", {
      chat_id: chatId,
      text: "JobSearch bot. Commands: /status /run",
    });
    return;
  }
  if (text === "/status") {
    let line = "DB: not connected";
    if (process.env.DATABASE_URL) {
      await withClient(async (client) => {
        const { rows } = await client.query(
          `SELECT
            (SELECT COUNT(*) FROM jobs) AS jobs,
            (SELECT COUNT(*) FROM ai_reviews WHERE lower(verdict) IN ('apply','stretch')) AS ai,
            (SELECT COUNT(*) FROM notifications) AS notified`,
        );
        const r = rows[0] as Record<string, string>;
        line = `jobs=${r.jobs} ai_kept=${r.ai} notified=${r.notified}`;
      });
    }
    await tg(token, "sendMessage", { chat_id: chatId, text: line });
    return;
  }
  if (text === "/run") {
    spawnHourly();
    await tg(token, "sendMessage", {
      chat_id: chatId,
      text: "Started hourly pipeline in background.",
    });
  }
}

async function main(): Promise<void> {
  const configPath = process.argv[2] ?? "config.yaml";
  const cfg = loadConfig(configPath);
  const tgCfg = cfg.telegram ?? {};
  const token = (process.env.TELEGRAM_BOT_TOKEN ?? tgCfg.bot_token ?? "").trim();
  const admin = (process.env.ADMIN_NAME ?? tgCfg.admin_name ?? "").trim();
  if (!token || !admin) {
    throw new Error("TELEGRAM_BOT_TOKEN and ADMIN_NAME required");
  }

  let offset = 0;
  console.log("[bot] long-poll started");
  for (;;) {
    const data = await tg(token, "getUpdates", {
      offset,
      timeout: 30,
    });
    const updates = (data.result as Record<string, unknown>[]) ?? [];
    for (const u of updates) {
      const id = Number(u.update_id ?? 0);
      if (id >= offset) offset = id + 1;
      try {
        await handleUpdate(token, admin, u);
      } catch (err) {
        console.log(`[bot] update error: ${err instanceof Error ? err.message : err}`);
      }
    }
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});