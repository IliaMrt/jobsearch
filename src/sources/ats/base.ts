import { htmlToText, parseJobpostingHtml } from "../../discovery/jsonld.js";

export const USER_AGENT =
  "JobSearchBot/1.0 (personal job discovery; +polite)";

export interface AtsTarget {
  slug: string;
  base_url?: string | null;
  company?: string | null;
  provider: string;
  etag?: string | null;
  id?: number;
  meta?: Record<string, unknown>;
}

export interface PollResult {
  jobs: Record<string, unknown>[];
  etag?: string | null;
  not_modified?: boolean;
  error?: string;
}

export function companyOf(target: AtsTarget, fallback = ""): string {
  return (
    String(target.company ?? fallback ?? target.slug ?? "").trim()
  );
}

export function joinNonempty(parts: unknown[], sep = ", "): string {
  const seen: string[] = [];
  for (const p of parts) {
    const s = String(p ?? "").trim();
    if (s && !seen.includes(s)) seen.push(s);
  }
  return seen.join(sep);
}

export function isoFromMs(value: unknown): string {
  try {
    return new Date(Number(value)).toISOString();
  } catch {
    return "";
  }
}

export { htmlToText as text };

export async function getJson(
  url: string,
  target?: AtsTarget,
  init: RequestInit & { params?: Record<string, string> } = {},
): Promise<{ status: number; json: unknown; etag?: string | null }> {
  const u = new URL(url);
  if (init.params) {
    for (const [k, v] of Object.entries(init.params)) {
      u.searchParams.set(k, v);
    }
  }
  const headers: Record<string, string> = {
    "User-Agent": USER_AGENT,
    Accept: "application/json, text/xml, text/html;q=0.8",
    ...(init.headers as Record<string, string>),
  };
  if (target?.etag) headers["If-None-Match"] = String(target.etag);
  const r = await fetch(u, {
    ...init,
    headers,
    signal: init.signal ?? AbortSignal.timeout(30_000),
  });
  if (r.status === 304) {
    return { status: 304, json: null, etag: target?.etag ?? null };
  }
  if (!r.ok) throw new Error(`HTTP ${r.status} ${u.pathname}`);
  const ct = r.headers.get("content-type") ?? "";
  const json = ct.includes("json") ? await r.json() : await r.text();
  return { status: r.status, json, etag: r.headers.get("etag") };
}

export async function htmlListing(
  target: AtsTarget,
  linkRe: RegExp,
  opts: { maxPages?: number; pauseMs?: number } = {},
): Promise<PollResult> {
  const base = String(target.base_url ?? "").replace(/\/$/, "");
  if (!base) return { jobs: [], error: "missing base_url" };

  const maxPages = Number(
    (target.meta?.max_job_pages as number | undefined) ?? opts.maxPages ?? 25,
  );
  const pauseMs = opts.pauseMs ?? 300;

  const headers: Record<string, string> = {
    "User-Agent": USER_AGENT,
    Accept: "text/html;q=0.8",
  };
  if (target.etag) headers["If-None-Match"] = String(target.etag);

  const r = await fetch(base, { headers, signal: AbortSignal.timeout(30_000) });
  if (r.status === 304) {
    return { jobs: [], not_modified: true, etag: target.etag ?? null };
  }
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const page = await r.text();
  const company = companyOf(target);
  const rows: Record<string, unknown>[] = [];
  const seen = new Set<string>();

  const add = (posting: Record<string, unknown>, pageUrl: string) => {
    let url = String(posting.url ?? pageUrl);
    try {
      url = new URL(url, pageUrl).toString();
    } catch {
      /* keep */
    }
    if (seen.has(url)) return;
    seen.add(url);
    rows.push({
      ...posting,
      url,
      company: posting.company_name ?? company,
    });
  };

  for (const posting of parseJobpostingHtml(page)) {
    add(posting, base);
  }

  const baseHost = new URL(base).hostname;
  const links: string[] = [];
  for (const m of page.matchAll(/href=["']([^"'#]+)["']/g)) {
    let href = m[1]!.replace(/&amp;/g, "&");
    try {
      href = new URL(href, base).toString();
    } catch {
      continue;
    }
    const host = new URL(href).hostname;
    if (host !== baseHost && !href.includes("join.com")) continue;
    if (linkRe.test(href) && !links.includes(href) && !seen.has(href)) {
      links.push(href);
    }
  }

  for (const href of links.slice(0, maxPages)) {
    await new Promise((res) => setTimeout(res, pauseMs));
    try {
      const jr = await fetch(href, {
        headers: { "User-Agent": USER_AGENT },
        signal: AbortSignal.timeout(30_000),
      });
      if (!jr.ok) continue;
      const html = await jr.text();
      for (const posting of parseJobpostingHtml(html)) {
        add(posting, href);
      }
    } catch {
      continue;
    }
  }

  return { jobs: rows, etag: r.headers.get("etag") };
}