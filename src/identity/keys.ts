import { createHash } from "node:crypto";
import { norm } from "../shared/textnorm.js";

const TRACKING_PARAMS = new Set([
  "utm_source",
  "utm_medium",
  "utm_campaign",
  "utm_term",
  "utm_content",
  "utm_id",
  "gclid",
  "fbclid",
  "mc_cid",
  "mc_eid",
  "ref",
  "src",
  "source",
  "si",
  "trk",
]);

const STRONG_REMOTE =
  /(?:100%\s*remote|fully remote|full remote|remote[-\s]?first|deutschlandweit(?:\s+remote)?|bundesweit(?:\s+remote)?|ortsunabh(?:ä|a)ngig|remote across (?:germany|deutschland)|remote within (?:germany|deutschland|europe|eu)|arbeiten von überall|vollständig remote|voll remote|remote[-\s]?only|homeoffice 100|home office 100)/i;

const WEAK_REMOTE =
  /(?:homeoffice möglich|home office möglich|remote möglich|homeoffice optional|teilweise remote|remote option)/i;

const INDEED_JK_RE = /(?:^|[?&])jk=([a-zA-Z0-9]+)/i;

export function isGenericBoardUrl(url: string): boolean {
  const raw = String(url || "").trim();
  if (!raw) return true;
  try {
    const parsed = new URL(raw);
    const host = parsed.hostname.toLowerCase();
    const path = parsed.pathname.replace(/\/$/, "") || "/";
    if (host.includes("indeed.")) {
      if (parsed.searchParams.get("jk") || parsed.searchParams.get("vjk")) {
        return false;
      }
      return path.endsWith("viewjob") || path === "/";
    }
  } catch {
    return true;
  }
  return false;
}

export function canonicalizeUrl(
  url: string,
  source = "",
): { canonical: string; externalId: string | null } {
  let raw = String(url || "").trim();
  if (!raw || ["nan", "none", "null"].includes(raw.toLowerCase())) {
    return { canonical: "", externalId: null };
  }
  if (source === "arbeitnow" && !raw.startsWith("http")) {
    raw = `https://www.arbeitnow.com/jobs/${raw}`;
  }

  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return { canonical: "", externalId: null };
  }

  const host = parsed.hostname.toLowerCase();
  let path = parsed.pathname || "";
  const params = new URLSearchParams(parsed.search);
  let externalId: string | null = null;

  if (host.includes("indeed.")) {
    let jk = params.get("jk") || params.get("vjk");
    if (!jk) {
      const m = INDEED_JK_RE.exec(raw);
      jk = m?.[1] ?? null;
    }
    if (jk) {
      externalId = jk;
      const next = new URLSearchParams({ jk });
      path = "/viewjob";
      parsed.search = next.toString();
    } else {
      return { canonical: "", externalId: null };
    }
  } else if (host.includes("linkedin.")) {
    const m = path.match(/\/jobs\/view\/(\d+)/);
    if (m) {
      externalId = m[1]!;
      path = `/jobs/view/${externalId}`;
      parsed.search = "";
    } else {
      stripTracking(params);
      parsed.search = params.toString();
    }
  } else if (host.includes("arbeitsagentur.de") || source === "jobsuche") {
    const m = path.match(/\/jobdetail\/([^/?#]+)/);
    if (m) {
      externalId = m[1]!;
      parsed.search = "";
    } else {
      stripTracking(params);
      parsed.search = params.toString();
    }
  } else if (host.includes("jobs.personio.de") || source === "personio") {
    const m = path.match(/\/job\/(\d+)/) || raw.match(/[?&]id=(\d+)/);
    if (m) externalId = m[1]!;
    stripTracking(params);
    parsed.search = params.toString();
  } else if (host.includes("greenhouse.io") || source === "greenhouse") {
    const m = path.match(/\/jobs\/(\d+)/);
    if (m) {
      externalId = m[1]!;
      parsed.search = "";
    } else {
      stripTracking(params);
      parsed.search = params.toString();
    }
  } else if (host.includes("lever.co") || source === "lever") {
    const parts = path.split("/").filter(Boolean);
    if (parts.length >= 2) externalId = parts[parts.length - 1]!;
    stripTracking(params);
    parsed.search = params.toString();
  } else {
    stripTracking(params);
    parsed.search = params.toString();
  }

  if (path !== "/" && path.endsWith("/")) path = path.slice(0, -1);
  parsed.pathname = path || "/";
  parsed.hash = "";
  return { canonical: parsed.toString().replace(/\?$/, ""), externalId };
}

function stripTracking(params: URLSearchParams): void {
  for (const key of [...params.keys()]) {
    if (TRACKING_PARAMS.has(key.toLowerCase())) params.delete(key);
  }
}

export function jobId(
  source: string,
  title: string,
  company: string,
  url: string,
  externalId?: string | null,
): string {
  const raw = externalId
    ? `${source}|ext|${externalId}`
    : `${source}|${norm(company)}|${norm(title)}|${canonicalizeUrl(url, source).canonical || url}`;
  return createHash("sha1").update(raw).digest("hex").slice(0, 16);
}

export function contentHash(
  title: string,
  company: string,
  description: string,
  url: string,
): string {
  const blob = `${norm(company)}|${norm(title)}|${norm(description).slice(0, 4000)}|${url}`;
  return createHash("sha1").update(blob).digest("hex").slice(0, 20);
}

export function softKey(company: string, title: string): string {
  const c = (norm(company) || "").replace(/[^a-z0-9]+/g, "");
  const t = (norm(title) || "").replace(/[^a-z0-9]+/g, "");
  if (!c || !t) return "";
  return `${c}|${t}`;
}

export function descriptionFingerprint(description: string): string {
  let t = norm(String(description || ""));
  t = t.replace(/\s+/g, " ").trim();
  if (t.length < 80) return "";
  return createHash("sha1").update(t.slice(0, 2500)).digest("hex").slice(0, 20);
}

export function remoteStrength(
  text: string,
  isRemoteFlag = false,
): "strong" | "weak" | "flag" | "none" {
  if (STRONG_REMOTE.test(text)) return "strong";
  if (isRemoteFlag) return "flag";
  if (WEAK_REMOTE.test(text) || /\bremote\b|homeoffice|home office/i.test(text)) {
    return "weak";
  }
  return "none";
}

export function locationBucket(
  location: string,
  opts: { workMode?: string | null; remoteStrengthValue?: string } = {},
): string {
  const strength = opts.remoteStrengthValue ?? "none";
  if (opts.workMode === "remote" && (strength === "strong" || strength === "flag")) {
    return "DE-REMOTE";
  }
  if (strength === "strong") return "DE-REMOTE";
  return (norm(location) || "unknown").slice(0, 80);
}

export function canonicalKey(opts: {
  company: string;
  title: string;
  location?: string;
  workMode?: string | null;
  remoteStrengthValue?: string;
  applyUrl?: string;
  externalId?: string | null;
  source?: string;
}): string {
  if (opts.externalId && opts.source) {
    return `ext|${opts.source}|${opts.externalId}`;
  }
  if (opts.applyUrl && !isGenericBoardUrl(opts.applyUrl)) {
    const { canonical, externalId } = canonicalizeUrl(
      opts.applyUrl,
      opts.source ?? "",
    );
    if (externalId && opts.source) return `ext|${opts.source}|${externalId}`;
    if (canonical) return `url|${norm(canonical)}`;
  }
  const bucket = locationBucket(opts.location ?? "", {
    workMode: opts.workMode,
    remoteStrengthValue: opts.remoteStrengthValue ?? "none",
  });
  const mode =
    opts.workMode ||
    ((opts.remoteStrengthValue ?? "none") !== "none" ? "remote" : "unknown");
  return `ct|${norm(opts.company)}|${norm(opts.title)}|${bucket}|${mode}`;
}

export function sanitizeText(value: unknown, joinLists = false): string {
  if (value == null) return "";
  if (typeof value === "number" && !Number.isFinite(value)) return "";
  if (joinLists && Array.isArray(value)) {
    return value.map((x) => sanitizeText(x)).filter(Boolean).join(", ");
  }
  const s = String(value).trim();
  if (!s || ["nan", "none", "null", "nat"].includes(s.toLowerCase())) return "";
  return s;
}
