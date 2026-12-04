import type { AppConfig, Job } from "../types.js";
import type { CollectStats } from "../shared/rate-limit.js";
import { normalizeRow } from "./common.js";
import { norm } from "../shared/textnorm.js";

const USER_AGENT = "JobSearchBot/1.0 (personal job discovery)";
const TITLE_RE =
  /^(?<title>.+?)\s+@\s+(?<company>.+?)(?:\s*\[(?<salary>[^\]]+)\])?\s*$/;

const STACK_KEYS = ["node", "nodejs", "typescript", "nestjs", "node.js"];
const REMOTE_KEYS = [
  "homeoffice",
  "home office",
  "remote",
  "deutschlandweit",
  "ortsunabhängig",
  "ortsunabhangig",
  "fully remote",
  "100% remote",
];

export function stripUtm(url: string): string {
  try {
    const p = new URL(url);
    for (const k of [...p.searchParams.keys()]) {
      if (k.toLowerCase().startsWith("utm_")) p.searchParams.delete(k);
    }
    return p.toString();
  } catch {
    return url;
  }
}

export function parseGtjTitle(raw: string): {
  title: string;
  company: string;
  salary: string;
} | null {
  const m = TITLE_RE.exec(String(raw ?? "").trim());
  if (!m?.groups) return null;
  return {
    title: m.groups.title!.trim(),
    company: m.groups.company!.trim(),
    salary: (m.groups.salary ?? "").trim(),
  };
}

function localTag(tag: string): string {
  const i = tag.indexOf("}");
  return i >= 0 ? tag.slice(i + 1) : tag;
}

export function* iterRssItems(xml: string): Generator<{
  title: string;
  link: string;
  description: string;
}> {
  const itemRe = /<item\b[^>]*>([\s\S]*?)<\/item>/gi;
  for (const m of xml.matchAll(itemRe)) {
    const block = m[1] ?? "";
    let title = "";
    let link = "";
    let desc = "";
    const titleM = /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(block);
    if (titleM) title = titleM[1]!.replace(/<!\[CDATA\[|\]\]>/g, "").trim();
    const linkM = /<link\b[^>]*>([\s\S]*?)<\/link>/i.exec(block);
    if (linkM) link = linkM[1]!.replace(/<!\[CDATA\[|\]\]>/g, "").trim();
    const descM = /<description\b[^>]*>([\s\S]*?)<\/description>/i.exec(block);
    if (descM) desc = descM[1]!.replace(/<[^>]+>/g, " ").trim();
    void localTag;
    yield { title, link, description: desc };
  }
}

function stackOk(blob: string, require: boolean): boolean {
  if (!require) return true;
  if (STACK_KEYS.some((k) => blob.includes(k))) return true;
  return (
    blob.includes("backend") &&
    (blob.includes("ts ") || blob.includes(" ts") || blob.includes("typescrit"))
  );
}

export async function collectGermantechjobs(
  cfg: AppConfig,
  stats: CollectStats,
): Promise<Job[]> {
  const gtj = cfg.collect.germantechjobs ?? {};
  if (gtj.enabled === false) return [];

  const url = String(gtj.url ?? "https://germantechjobs.de/rss").trim();
  const timeoutMs = (gtj.timeout_sec ?? 40) * 1000;
  const stackPrefilter = gtj.stack_prefilter !== false;
  const maxN = gtj.max_items != null ? Number(gtj.max_items) : null;

  const out: Job[] = [];
  const seen = new Set<string>();
  console.log(`[germantechjobs] GET ${url}`);

  let body: string;
  try {
    const r = await fetch(url, {
      headers: { "User-Agent": USER_AGENT },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (r.status === 429) {
      stats.addEvent("germantechjobs", "rss", 1, "HTTP 429");
      return [];
    }
    if (r.status >= 500) {
      stats.addEvent("germantechjobs", "rss", 1, `HTTP ${r.status}`);
      stats.incomplete = true;
      return [];
    }
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    body = await r.text();
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    stats.addEvent("germantechjobs", "rss", 1, msg.slice(0, 200));
    stats.incomplete = true;
    console.log(`  !! germantechjobs: ${msg}`);
    return [];
  }

  let kept = 0;
  let skippedTitle = 0;
  let skippedStack = 0;

  for (const item of iterRssItems(body)) {
    if (maxN != null && kept >= maxN) break;
    const parsed = parseGtjTitle(item.title);
    if (!parsed) {
      skippedTitle += 1;
      continue;
    }
    const link = stripUtm(item.link);
    if (!link || seen.has(link)) continue;
    const desc = item.description;
    const blob = norm(`${parsed.title} ${parsed.company} ${desc}`);
    if (!stackOk(blob, stackPrefilter)) {
      skippedStack += 1;
      continue;
    }
    seen.add(link);
    const isRemote = REMOTE_KEYS.some((k) => blob.includes(k));
    out.push(
      normalizeRow(
        {
          title: parsed.title,
          company: parsed.company,
          location: "",
          description: desc,
          url: link,
          date_posted: "",
          is_remote: isRemote,
        },
        "germantechjobs",
      ),
    );
    kept += 1;
  }

  console.log(
    `  -> kept=${kept} skip_title=${skippedTitle} skip_stack=${skippedStack}`,
  );
  stats.addRun({ source: "germantechjobs", query: "rss", rows: kept });
  return out;
}