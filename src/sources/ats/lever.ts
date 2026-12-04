import type { AtsTarget, PollResult } from "./base.js";
import { companyOf, getJson, isoFromMs, joinNonempty, text } from "./base.js";

export async function fetch(target: AtsTarget): Promise<PollResult> {
  const slug = target.slug;
  const api = String(target.base_url ?? "").includes(".eu.")
    ? "api.eu.lever.co"
    : "api.lever.co";
  const { status, json, etag } = await getJson(
    `https://${api}/v0/postings/${slug}`,
    target,
    { params: { mode: "json" } },
  );
  if (status === 304) {
    return { jobs: [], not_modified: true, etag: target.etag ?? null };
  }
  const list = (json as Record<string, unknown>[]) ?? [];
  const jobs: Record<string, unknown>[] = [];
  for (const j of list) {
    const cat = (j.categories as Record<string, unknown>) ?? {};
    const lists = ((j.lists as Record<string, unknown>[]) ?? [])
      .map(
        (x) =>
          `${x.text ?? ""}\n${text(x.content)}`,
      )
      .join("\n\n");
    const desc = [j.descriptionPlain ?? text(j.description), lists, text(j.additional)]
      .filter(Boolean)
      .join("\n\n");
    const loc = joinNonempty([
      cat.location,
      ...(((cat.allLocations as unknown[]) ?? []).map(String)),
    ]);
    jobs.push({
      title: j.text ?? "",
      company: companyOf(target),
      location: loc,
      description: desc,
      url: j.hostedUrl ?? "",
      apply_url: j.applyUrl ?? j.hostedUrl ?? "",
      external_id: `${slug}:${j.id}`,
      date_posted: isoFromMs(j.createdAt),
      job_type: cat.commitment ?? "",
      is_remote: String(j.workplaceType ?? "").toLowerCase() === "remote",
    });
  }
  return { jobs, etag };
}