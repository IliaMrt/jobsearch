import type { AtsTarget, PollResult } from "./base.js";
import { companyOf, getJson, joinNonempty, text } from "./base.js";

export async function fetch(target: AtsTarget): Promise<PollResult> {
  const slug = target.slug;
  const { status, json, etag } = await getJson(
    `https://apply.workable.com/api/v1/widget/accounts/${slug}`,
    target,
    { params: { details: "true" } },
  );
  if (status === 304) {
    return { jobs: [], not_modified: true, etag: target.etag ?? null };
  }
  const data = (json as Record<string, unknown>) ?? {};
  const jobs: Record<string, unknown>[] = [];
  for (const j of (data.jobs as Record<string, unknown>[]) ?? []) {
    const locs = ((j.locations as Record<string, unknown>[]) ?? [])
      .filter((x) => x && typeof x === "object")
      .map((x) =>
        joinNonempty([x.city, x.region, x.country]),
      );
    const loc =
      joinNonempty(locs) ||
      joinNonempty([j.city, j.state, j.country]);
    jobs.push({
      title: j.title ?? "",
      company: companyOf(target, String(data.name ?? "")),
      location: loc,
      description: text(j.description),
      url: j.url ?? j.shortlink ?? "",
      apply_url: j.application_url ?? j.url ?? "",
      external_id: `${slug}:${j.shortcode ?? j.code}`,
      date_posted: j.published_on ?? j.created_at ?? "",
      job_type: j.employment_type ?? "",
      is_remote: Boolean(j.telecommuting),
    });
  }
  return { jobs, etag };
}