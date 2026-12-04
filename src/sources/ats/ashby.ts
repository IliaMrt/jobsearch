import type { AtsTarget, PollResult } from "./base.js";
import { companyOf, getJson, joinNonempty, text } from "./base.js";

export async function fetch(target: AtsTarget): Promise<PollResult> {
  const slug = target.slug;
  const { status, json, etag } = await getJson(
    `https://api.ashbyhq.com/posting-api/job-board/${slug}`,
    target,
  );
  if (status === 304) {
    return { jobs: [], not_modified: true, etag: target.etag ?? null };
  }
  const payload = json as { jobs?: Record<string, unknown>[] };
  const jobs: Record<string, unknown>[] = [];
  for (const j of payload.jobs ?? []) {
    if (j.isListed === false) continue;
    const sec = ((j.secondaryLocations as unknown[]) ?? []).map((s) =>
      typeof s === "object" && s ? (s as Record<string, unknown>).location : s,
    );
    jobs.push({
      title: j.title ?? "",
      company: companyOf(target),
      location: joinNonempty([j.location, ...sec.map(String)]),
      description:
        j.descriptionPlain ?? text(j.descriptionHtml),
      url: j.jobUrl ?? "",
      apply_url: j.applyUrl ?? j.jobUrl ?? "",
      external_id: `${slug}:${j.id}`,
      date_posted: j.publishedAt ?? "",
      job_type: j.employmentType ?? "",
      is_remote:
        Boolean(j.isRemote) ||
        String(j.workplaceType ?? "").toLowerCase() === "remote",
    });
  }
  return { jobs, etag };
}