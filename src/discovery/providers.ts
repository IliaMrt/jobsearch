/** Detect ATS provider and slug from a careers URL. */

export interface AtsRef {
  provider: string;
  slug: string;
  base_url: string;
  domain: string;
}

const RESERVED = new Set([
  "www", "app", "api", "apply", "jobs", "careers", "support", "help", "blog",
]);

function sub(host: string, suffix: string): string | null {
  if (!host.endsWith("." + suffix)) return null;
  const label = host.slice(0, -(suffix.length + 1)).split(".").pop();
  if (!label || RESERVED.has(label)) return null;
  return label;
}

function firstPath(path: string, skip: string[] = []): string | null {
  const skipSet = new Set(skip.map((s) => s.toLowerCase()));
  for (const part of path.split("/")) {
    if (part && !skipSet.has(part.toLowerCase())) return part;
  }
  return null;
}

function hashToken(slug: string): boolean {
  const s = slug.trim().toLowerCase();
  return s.length >= 8 && /^[0-9a-f]+$/.test(s);
}

export function detectAts(url: string | null | undefined): AtsRef | null {
  const raw = String(url ?? "").trim();
  if (!raw.toLowerCase().startsWith("http")) return null;
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return null;
  }
  const host = parsed.hostname.toLowerCase();
  const path = parsed.pathname || "";
  if (!host) return null;

  for (const suf of ["jobs.personio.de", "jobs.personio.com"]) {
    const slug = sub(host, suf);
    if (slug) {
      return {
        provider: "personio",
        slug,
        base_url: `https://${slug}.${suf}`,
        domain: host,
      };
    }
  }

  if (host.endsWith("greenhouse.io")) {
    let slug: string | null = null;
    if (host.startsWith("boards-api.")) {
      const parts = path.split("/").filter(Boolean);
      if (parts.length >= 3 && parts[0] === "v1" && parts[1] === "boards") {
        slug = parts[2] ?? null;
      }
    } else if (
      [
        "boards.greenhouse.io",
        "job-boards.greenhouse.io",
        "boards.eu.greenhouse.io",
        "job-boards.eu.greenhouse.io",
      ].includes(host)
    ) {
      slug =
        parsed.searchParams.get("for") ||
        firstPath(path, ["embed", "jobs", "v1"]);
    }
    if (slug) {
      slug = slug.toLowerCase();
      return {
        provider: "greenhouse",
        slug,
        base_url: `https://boards.greenhouse.io/${slug}`,
        domain: host,
      };
    }
  }

  if (host === "jobs.lever.co" || host === "jobs.eu.lever.co") {
    const slug = firstPath(path);
    if (slug) {
      return {
        provider: "lever",
        slug,
        base_url: `https://${host}/${slug}`,
        domain: host,
      };
    }
  }

  const recruiteeSlug = sub(host, "recruitee.com");
  if (recruiteeSlug) {
    return {
      provider: "recruitee",
      slug: recruiteeSlug,
      base_url: `https://${recruiteeSlug}.recruitee.com`,
      domain: host,
    };
  }

  if (host === "jobs.ashbyhq.com") {
    const slug = firstPath(path);
    if (slug) {
      return {
        provider: "ashby",
        slug,
        base_url: `https://jobs.ashbyhq.com/${slug}`,
        domain: host,
      };
    }
  }

  if (host === "apply.workable.com") {
    const parts = path.split("/").filter(Boolean);
    if (parts[0]?.toLowerCase() === "j") return null;
    const slug = firstPath(path, ["api", "j", "widgets", "widget"]);
    if (slug && !hashToken(slug)) {
      return {
        provider: "workable",
        slug: slug.toLowerCase(),
        base_url: `https://apply.workable.com/${slug.toLowerCase()}`,
        domain: host,
      };
    }
  } else {
    const wSlug = sub(host, "workable.com");
    if (wSlug && !hashToken(wSlug)) {
      return {
        provider: "workable",
        slug: wSlug,
        base_url: `https://apply.workable.com/${wSlug}`,
        domain: host,
      };
    }
  }

  const sgSlug = sub(host, "softgarden.io");
  if (sgSlug) {
    return {
      provider: "softgarden",
      slug: sgSlug,
      base_url: `https://${sgSlug}.softgarden.io`,
      domain: host,
    };
  }

  for (const suf of ["dvinci-hr.com", "dvinci-easy.com"]) {
    const slug = sub(host, suf);
    if (slug) {
      return {
        provider: "dvinci",
        slug,
        base_url: `https://${slug}.${suf}`,
        domain: host,
      };
    }
  }

  if (host === "join.com" || host === "www.join.com") {
    const parts = path.split("/").filter(Boolean);
    if (parts.length >= 2 && parts[0] === "companies") {
      return {
        provider: "join",
        slug: parts[1]!,
        base_url: `https://join.com/companies/${parts[1]}`,
        domain: "join.com",
      };
    }
  } else {
    const joinSlug = sub(host, "join.com");
    if (joinSlug) {
      return {
        provider: "join",
        slug: joinSlug,
        base_url: `https://join.com/companies/${joinSlug}`,
        domain: host,
      };
    }
  }

  return null;
}