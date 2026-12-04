import type { AtsTarget, PollResult } from "./base.js";
import { companyOf, getJson, joinNonempty, text } from "./base.js";

export async function fetch(target: AtsTarget): Promise<PollResult> {
  const base = String(target.base_url ?? "").replace(/\/$/, "");
  const { status, json, etag } = await getJson(`${base}/api/offers`, target);
  if (status === 304) {
    return { jobs: [], not_modified: true, etag: target.etag ?? null };
  }
  const offers = ((json as Record<string, unknown>).offers ??
    []) as Record<string, unknown>[];
  const jobs: Record<string, unknown>[] = [];
  for (const j of offers) {
    if (j.status != null && j.status !== "published") continue;
    const loc =
      j.location ?? joinNonempty([j.city, j.country]);
    jobs.push({
      title: j.title ?? "",
      company: j.company_name ?? companyOf(target),
      location: loc,
      description: [text(j.description), text(j.requirements)]
        .filter(Boolean)
        .join("\n\n"),
      url: j.careers_url ?? `${base}/o/${j.slug}`,
      external_id: `${target.slug}:${j.id}`,
      date_posted: j.published_at ?? j.created_at ?? "",
      job_type: j.employment_type_code ?? "",
      is_remote: Boolean(j.remote),
    });
  }
  return { jobs, etag };
}