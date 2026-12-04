import { norm } from "../shared/textnorm.js";
import type { Job } from "../types.js";
import {
  canonicalizeUrl,
  canonicalKey,
  contentHash,
  descriptionFingerprint,
  isGenericBoardUrl,
  jobId,
  remoteStrength,
  sanitizeText,
  softKey,
} from "../identity/keys.js";

export {
  canonicalizeUrl,
  canonicalKey,
  contentHash,
  descriptionFingerprint,
  isGenericBoardUrl,
  jobId,
  remoteStrength,
  sanitizeText,
  softKey,
} from "../identity/keys.js";

function pickUsableUrl(
  candidates: string[],
  source: string,
): { url: string; externalId: string | null } {
  for (const cand of candidates) {
    const raw = sanitizeText(cand);
    if (!raw || isGenericBoardUrl(raw)) continue;
    const { canonical, externalId } = canonicalizeUrl(raw, source);
    if (canonical) return { url: canonical, externalId };
  }
  return { url: "", externalId: null };
}

export function normalizeRow(
  row: Record<string, unknown>,
  source: string,
): Job {
  const title = sanitizeText(row.title ?? row.job_title);
  const company = sanitizeText(row.company ?? row.company_name);
  const location = sanitizeText(row.location, true);
  const description = sanitizeText(
    row.description ?? row.job_description ?? "",
  );

  const jobUrl = sanitizeText(row.job_url ?? row.url ?? row.slug);
  const directUrl = sanitizeText(row.job_url_direct ?? row.apply_url);
  const providerExt = sanitizeText(row.external_id) || null;

  const fromSource = pickUsableUrl([jobUrl], source);
  const fromApply = pickUsableUrl([directUrl, jobUrl], source);

  const externalId =
    providerExt || fromApply.externalId || fromSource.externalId || null;

  let url = fromSource.url || fromApply.url;
  let sourceUrl = fromSource.url || url;
  let applyUrl = fromApply.url || sourceUrl || url;

  if (!sourceUrl) sourceUrl = url;
  if (!applyUrl) applyUrl = url;

  let isRemote = Boolean(row.is_remote);
  const blob = `${title} ${location} ${description}`;
  if (!isRemote) {
    isRemote = ["remote", "homeoffice", "work from home", "wfh"].some((s) =>
      norm(blob).includes(s),
    );
  }
  const strength = remoteStrength(blob, isRemote);
  const workModeHint =
    (typeof row.work_mode === "string" ? row.work_mode : null) ||
    (strength !== "none" ? "remote" : null);

  const ckey = canonicalKey({
    company,
    title,
    location,
    workMode: workModeHint,
    remoteStrengthValue: strength,
    applyUrl: applyUrl || url,
    externalId,
    source,
  });
  const chash = contentHash(title, company, description, url || sourceUrl);
  const fp = descriptionFingerprint(description);
  let contentQuality = sanitizeText(row.content_quality) || "full";
  if (!url && !externalId) contentQuality = "invalid_identity";

  return {
    id: jobId(source, title, company, url || sourceUrl, externalId),
    source,
    title,
    company,
    location,
    is_remote_flag: isRemote,
    url,
    description,
    date_posted: sanitizeText(row.date_posted ?? row.created_at),
    job_type: sanitizeText(row.job_type),
    collected_at: new Date().toISOString(),
    source_url: sourceUrl || null,
    apply_url: applyUrl || null,
    external_id: externalId,
    canonical_key: ckey,
    content_hash: chash,
    content_quality: contentQuality,
    soft_key: softKey(company, title) || null,
    description_fingerprint: fp || null,
  };
}

/** EU / DACH / timezone signals used by Remotive & Jobicy. */
export function europeOrDeLocation(text: string): boolean {
  const t = norm(text);
  const keys = [
    "german",
    "germany",
    "deutschland",
    "austria",
    "österreich",
    "osterreich",
    "switzerland",
    "schweiz",
    "liechtenstein",
    "dach",
    "dach region",
    "europe",
    "europa",
    "eu",
    "emea",
    "worldwide",
    "world wide",
    "anywhere",
    "remote",
    "cet",
    "cest",
    "timezone: europe",
  ];
  return keys.some((k) => t.includes(k));
}
