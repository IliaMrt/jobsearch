/** Parse schema.org JobPosting from JSON-LD in HTML. */

const SCRIPT_RE =
  /<script[^>]+type\s*=\s*["']?application\/ld\+json["']?[^>]*>(.*?)<\/script>/gis;
const TAG_RE = /<[^>]+>/g;
const BR_RE = /<\s*(?:br\s*\/?|\/p|\/li|\/h[1-6]|\/tr)\s*>/gi;
const WS_RE = /[ \t\r\f\v]+/g;
const NL_RE = /\n\s*\n+/g;

export function htmlToText(value: unknown): string {
  let s = String(value ?? "");
  if (!s) return "";
  if (s.includes("&lt;") && !s.includes("<")) {
    s = s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
  }
  s = s.replace(/<li[^>]*>/gi, "\n- ");
  s = s.replace(BR_RE, "\n");
  s = s.replace(TAG_RE, " ");
  s = s.replace(/&nbsp;/g, " ");
  s = "\n"
    .concat(
      s
        .split("\n")
        .map((ln) => ln.replace(WS_RE, " ").trim())
        .join("\n"),
    )
    .replace(NL_RE, "\n\n")
    .trim();
  return s;
}

function isJobPosting(node: unknown): boolean {
  if (!node || typeof node !== "object") return false;
  const t = (node as Record<string, unknown>)["@type"];
  const types = Array.isArray(t) ? t : [t];
  return types.some(
    (x) => String(x).toLowerCase().split("/").pop() === "jobposting",
  );
}

function walk(node: unknown, out: Record<string, unknown>[], depth = 0): void {
  if (depth > 6) return;
  if (Array.isArray(node)) {
    for (const x of node) walk(x, out, depth + 1);
  } else if (node && typeof node === "object") {
    const o = node as Record<string, unknown>;
    if (isJobPosting(o)) {
      out.push(o);
      return;
    }
    for (const key of ["@graph", "mainEntity", "itemListElement", "item"]) {
      if (key in o) walk(o[key], out, depth + 1);
    }
  }
}

function nameOf(v: unknown): string {
  if (v && typeof v === "object") {
    const o = v as Record<string, unknown>;
    return String(o.name ?? o.legalName ?? "").trim();
  }
  if (Array.isArray(v)) return v.map(nameOf).filter(Boolean).join(", ");
  return String(v ?? "").trim();
}

function placeOf(loc: unknown): string {
  if (Array.isArray(loc)) {
    const seen: string[] = [];
    for (const x of loc) {
      const s = placeOf(x);
      if (s && !seen.includes(s)) seen.push(s);
    }
    return seen.join("; ");
  }
  if (!loc || typeof loc !== "object") return String(loc ?? "").trim();
  const o = loc as Record<string, unknown>;
  const addr = o.address ?? o;
  if (typeof addr === "string") return addr.trim();
  if (!addr || typeof addr !== "object") return nameOf(loc);
  const a = addr as Record<string, unknown>;
  let country = a.addressCountry;
  if (country && typeof country === "object") {
    country = (country as Record<string, unknown>).name;
  }
  const parts = [a.addressLocality, a.addressRegion, country]
    .map((x) => String(x ?? "").trim())
    .filter(Boolean);
  const uniq = [...new Set(parts)];
  return uniq.join(", ") || nameOf(loc);
}

function mapNode(node: Record<string, unknown>): Record<string, unknown> {
  const locType = node.jobLocationType;
  const locTypes = Array.isArray(locType) ? locType : [locType];
  const isRemote = locTypes.some(
    (x) => String(x).toUpperCase() === "TELECOMMUTE",
  );
  let location = placeOf(node.jobLocation);
  if (!location && isRemote) {
    location = placeOf(node.applicantLocationRequirements) || "Remote";
  }
  const emp = node.employmentType;
  let url = node.url ?? "";
  if (Array.isArray(url)) url = url[0] ?? "";
  if (!url) {
    const main = node.mainEntityOfPage;
    url =
      typeof main === "object" && main
        ? String((main as Record<string, unknown>)["@id"] ?? "")
        : String(main ?? "");
  }
  const ident = node.identifier;
  const identVal =
    ident && typeof ident === "object"
      ? (ident as Record<string, unknown>).value
      : ident;
  return {
    title: htmlToText(node.title ?? node.name),
    company_name: nameOf(node.hiringOrganization),
    location,
    description: htmlToText(node.description),
    url: String(url).trim(),
    date_posted: String(node.datePosted ?? "").trim(),
    is_remote: isRemote,
    job_type: Array.isArray(emp) ? emp.join(", ") : String(emp ?? ""),
    identifier: identVal != null && identVal !== "" ? String(identVal) : "",
  };
}

export function parseJobpostingHtml(html: string): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [];
  for (const m of html.matchAll(SCRIPT_RE)) {
    let blob = m[1]?.trim() ?? "";
    if (blob.startsWith("<!--")) {
      blob = blob.slice(4, blob.endsWith("-->") ? -3 : undefined).trim();
    }
    let data: unknown = null;
    for (const candidate of [blob, blob.replace(/&lt;/g, "<").replace(/&gt;/g, ">")]) {
      try {
        data = JSON.parse(candidate);
        break;
      } catch {
        /* try next */
      }
    }
    if (data == null) continue;
    const found: Record<string, unknown>[] = [];
    walk(data, found);
    for (const n of found) out.push(mapNode(n));
  }
  return out.filter((j) => String(j.title ?? "").trim());
}