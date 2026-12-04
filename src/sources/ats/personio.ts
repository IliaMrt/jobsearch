import type { AtsTarget, PollResult } from "./base.js";
import { companyOf, joinNonempty, text } from "./base.js";

function parsePersonioXml(xml: string, target: AtsTarget): Record<string, unknown>[] {
  const base = String(target.base_url ?? "").replace(/\/$/, "");
  const host = new URL(base).hostname;
  const rows: Record<string, unknown>[] = [];
  for (const m of xml.matchAll(/<position\b[^>]*>([\s\S]*?)<\/position>/gi)) {
    const block = m[1] ?? "";
    const pick = (tag: string) => {
      const re = new RegExp(`<${tag}[^>]*>([\\s\\S]*?)<\\/${tag}>`, "i");
      return re.exec(block)?.[1]?.trim() ?? "";
    };
    const pid = pick("id");
    const title = pick("name");
    if (!pid || !title) continue;
    const descParts: string[] = [];
    for (const d of block.matchAll(
      /<jobDescription\b[^>]*>([\s\S]*?)<\/jobDescription>/gi,
    )) {
      const inner = d[1] ?? "";
      const name = /<name[^>]*>([\s\S]*?)<\/name>/i.exec(inner)?.[1]?.trim() ?? "";
      const val = /<value[^>]*>([\s\S]*?)<\/value>/i.exec(inner)?.[1] ?? "";
      descParts.push(`${name}\n${text(val)}`.trim());
    }
    const offices = [pick("office")];
    rows.push({
      title,
      company: companyOf(target, pick("subcompany")),
      location: joinNonempty(offices),
      description: descParts.filter(Boolean).join("\n\n"),
      url: `https://${host}/job/${pid}`,
      external_id: `${target.slug}:${pid}`,
      date_posted: pick("createdAt"),
      job_type: joinNonempty([pick("employmentType"), pick("schedule")]),
    });
  }
  return rows;
}

export async function fetch(target: AtsTarget): Promise<PollResult> {
  const base = String(target.base_url ?? "").replace(/\/$/, "");
  const u = new URL(`${base}/xml`);
  u.searchParams.set("language", "de");
  const headers: Record<string, string> = { Accept: "text/xml" };
  if (target.etag) headers["If-None-Match"] = String(target.etag);
  const r = await globalThis.fetch(u, {
    headers,
    signal: AbortSignal.timeout(30_000),
  });
  if (r.status === 304) {
    return { jobs: [], not_modified: true, etag: target.etag ?? null };
  }
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const xml = await r.text();
  return { jobs: parsePersonioXml(xml, target), etag: r.headers.get("etag") };
}