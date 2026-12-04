import { config as loadDotenv } from "dotenv";
import { loadConfig } from "../shared/io.js";
import { withClient } from "../db/index.js";
import {
  collapseBySoftKey,
  fetchPendingNotifications,
  markNotified,
} from "../db/notifications.js";

const TG_API = "https://api.telegram.org";

function escapeHtml(text: string): string {
  return String(text)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function formatMessage(row: Record<string, unknown>): string {
  const verdict = String(row.verdict ?? "").toUpperCase();
  const score = row.ai_score ?? "?";
  return (
    `<b>${verdict} ${score}</b> ${escapeHtml(String(row.title ?? ""))}\n` +
    `${escapeHtml(String(row.company ?? ""))}\n` +
    `${row.url}\n` +
    `${escapeHtml(String(row.summary_de ?? ""))}`
  );
}

/** Inline CRM actions expected by `telegram/bot.ts` callbacks `a|s|m:<jobId>`. */
export function crmKeyboard(jobId: string): {
  inline_keyboard: { text: string; callback_data: string }[][];
} {
  const id = String(jobId).slice(0, 60);
  return {
    inline_keyboard: [
      [
        { text: "Applied", callback_data: `a:${id}` },
        { text: "Skip", callback_data: `s:${id}` },
        { text: "Maybe", callback_data: `m:${id}` },
      ],
    ],
  };
}

async function sendMessage(
  token: string,
  chatId: string,
  text: string,
  jobId: string,
): Promise<string | null> {
  const r = await fetch(`${TG_API}/bot${token}/sendMessage`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      chat_id: chatId,
      text,
      parse_mode: "HTML",
      disable_web_page_preview: true,
      reply_markup: crmKeyboard(jobId),
    }),
    signal: AbortSignal.timeout(60_000),
  });
  const data = (await r.json()) as {
    ok?: boolean;
    result?: { message_id?: number };
  };
  if (!data.ok) throw new Error(`Telegram send failed: ${JSON.stringify(data)}`);
  return data.result?.message_id != null ? String(data.result.message_id) : null;
}

export async function runNotify(configPath: string): Promise<number> {
  loadDotenv();
  const cfg = loadConfig(configPath);
  const tg = cfg.telegram ?? {};
  if (tg.enabled === false) {
    console.log("[notify] disabled in config");
    return 0;
  }
  if (!process.env.DATABASE_URL) {
    console.log("[notify] no DATABASE_URL");
    return 0;
  }

  const token = (process.env.TELEGRAM_BOT_TOKEN ?? tg.bot_token ?? "").trim();
  const admin = (process.env.ADMIN_NAME ?? tg.admin_name ?? "").trim();
  const chatId = (tg.chat_id ?? admin).trim();
  if (!token || !chatId) {
    throw new Error("TELEGRAM_BOT_TOKEN and ADMIN_NAME/chat_id required");
  }

  const maxPerRun = Number(tg.max_per_run ?? 20);
  const keepVerdicts = ["apply", "stretch"];

  let sent = 0;
  await withClient(async (client) => {
    let pending = await fetchPendingNotifications(client, {
      keepVerdicts,
      limit: maxPerRun * 3,
    });
    pending = collapseBySoftKey(pending, maxPerRun);

    const byCompany = new Map<string, number>();
    const maxPerCo = Number(tg.max_per_company_per_run ?? 3);

    for (const row of pending) {
      const company = String(row.company ?? "").toLowerCase() || "?";
      const n = byCompany.get(company) ?? 0;
      if (n >= maxPerCo) continue;

      const jobId = String(row.id);
      const msgId = await sendMessage(
        token,
        chatId,
        formatMessage(row),
        jobId,
      );
      await markNotified(client, jobId, "telegram", msgId);
      byCompany.set(company, n + 1);
      sent += 1;
      if (sent >= maxPerRun) break;
    }
  });

  console.log(`[notify] sent=${sent}`);
  return sent;
}
