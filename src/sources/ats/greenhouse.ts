import type { AtsTarget, PollResult } from "./base.js";
import { companyOf, getJson, joinNonempty, text } from "./base.js";

export async function fetch(target: AtsTarget): Promise<PollResult> {
  const slug = target.slug;
  const { status, json, etag } = await getJson(
    `https://boards-api.greenhouse.io/v1/boards/${slug}/jobs`,
    target,
    { params: { content: "true" } },
  );
  if (status === 304) {
    return { jobs: [], not_modified: true, etag: target.etag ?? null };
  }
  const payload = json as { jobs?: Record<string, unknown>[] };
  const jobs: Record<string, unknown>[] = [];
  for (const j of payload.jobs ?? []) {
    const offices = (j.offices as Record<string, unknown>[] | undefined) ?? [];
    const names = offices
      .filter((o) => o && typeof o === "object")
      .map((o) => o.name);
    const locObj = j.location as Record<string, unknown> | undefined;
    const loc = String(locObj?.name ?? "") || joinNonempty(names);
    jobs.push({
      title: j.title ?? "",
      company: j.company_name ?? companyOf(target),
      location: loc,
      description: text(j.content),
      url: j.absolute_url ?? "",
      external_id: `${slug}:${j.id}`,
      date_posted: j.first_published ?? j.updated_at ?? "",
    });
  }
  return { jobs, etag };
}