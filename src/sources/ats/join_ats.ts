import type { AtsTarget, PollResult } from "./base.js";
import { htmlListing } from "./base.js";

export async function fetch(target: AtsTarget): Promise<PollResult> {
  const slug = String(target.slug ?? "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const linkRe = new RegExp(`/companies/${slug}/\\d+`, "i");
  return htmlListing(target, linkRe);
}