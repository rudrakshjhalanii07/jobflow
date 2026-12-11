import { createHash } from "node:crypto";

// Normalisation used for duplicate detection. Everything here is pure and
// deterministic; tests live in normalize.test.ts.

const TRACKING_PARAMS = new Set([
  "ref", "refid", "ref_src", "source", "src", "trk", "trkinfo", "trackingid", "tracking_id",
  "gh_src", "lever-source", "lever-origin", "ashby_source", "utm_source", "utm_medium",
  "utm_campaign", "utm_term", "utm_content", "utm_id", "fbclid", "gclid", "mc_cid", "mc_eid",
  "eid", "originalsubdomain", "position", "pagenum", "lipi", "midtoken", "midsig", "otptoken",
  "recommendedflavor", "geoid", "keywords", "origin", "currentjobid",
]);

export type UrlIdentity = {
  canonicalUrl: string;
  /** Source-specific listing id when the URL reveals one. */
  platform?: "linkedin" | "greenhouse" | "lever" | "ashby" | "workable" | "recruitee" | "personio";
  platformId?: string;
};

/**
 * Reduce a job URL to a stable canonical form. Returns null for anything that
 * is not an http(s) URL.
 */
export function canonicalizeJobUrl(input: string | null | undefined): UrlIdentity | null {
  if (!input) return null;
  let url: URL;
  try {
    url = new URL(input.trim());
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;

  const host = url.hostname.toLowerCase().replace(/^www\./, "").replace(/^[a-z]{2}\.linkedin\.com$/, "linkedin.com");
  const path = url.pathname.replace(/\/+$/, "");

  // LinkedIn: /jobs/view/<slug>-<id> or /jobs/view/<id>, or ?currentJobId=<id>
  if (host === "linkedin.com") {
    const fromPath = path.match(/\/jobs\/view\/(?:[^/]*?-)?(\d{6,})/);
    const id = fromPath?.[1] ?? url.searchParams.get("currentJobId") ?? undefined;
    if (id && /^\d+$/.test(id)) {
      return { canonicalUrl: `https://linkedin.com/jobs/view/${id}`, platform: "linkedin", platformId: id };
    }
  }

  // Greenhouse: boards.greenhouse.io/<board>/jobs/<id>, job-boards.greenhouse.io/...,
  // or a company site embedding ?gh_jid=<id>
  if (host === "boards.greenhouse.io" || host === "job-boards.greenhouse.io" || host.endsWith(".greenhouse.io")) {
    const m = path.match(/^\/([^/]+)\/jobs\/(\d+)/);
    if (m) {
      return { canonicalUrl: `https://boards.greenhouse.io/${m[1].toLowerCase()}/jobs/${m[2]}`, platform: "greenhouse", platformId: m[2] };
    }
  }
  const ghJid = url.searchParams.get("gh_jid");

  // Lever: jobs.lever.co/<company>/<uuid>[/apply]
  if (host === "jobs.lever.co" || host === "jobs.eu.lever.co") {
    const m = path.match(/^\/([^/]+)\/([0-9a-f-]{36})/i);
    if (m) {
      return { canonicalUrl: `https://${host}/${m[1].toLowerCase()}/${m[2].toLowerCase()}`, platform: "lever", platformId: m[2].toLowerCase() };
    }
  }

  // Ashby: jobs.ashbyhq.com/<company>/<uuid>[/application]
  if (host === "jobs.ashbyhq.com") {
    const m = path.match(/^\/([^/]+)\/([0-9a-f-]{36})/i);
    if (m) {
      return { canonicalUrl: `https://jobs.ashbyhq.com/${m[1].toLowerCase()}/${m[2].toLowerCase()}`, platform: "ashby", platformId: m[2].toLowerCase() };
    }
  }

  // Workable: apply.workable.com/<account>/j/<code>[/apply] or apply.workable.com/j/<code>
  if (host === "apply.workable.com") {
    const m = path.match(/^(?:\/[^/]+)?\/j\/([0-9A-Za-z]{6,})/);
    if (m) return { canonicalUrl: `https://apply.workable.com/j/${m[1].toUpperCase()}`, platform: "workable", platformId: m[1].toUpperCase() };
  }

  // Recruitee: <company>.recruitee.com/o/<offer-slug>[/c/new]. Slugs are unique per company only.
  const recruitee = host.match(/^([a-z0-9-]+)\.recruitee\.com$/)?.[1];
  if (recruitee) {
    const m = path.match(/^\/o\/([a-z0-9-]+)/i);
    if (m) {
      const slug = m[1].toLowerCase();
      return { canonicalUrl: `https://${recruitee}.recruitee.com/o/${slug}`, platform: "recruitee", platformId: `${recruitee}/${slug}` };
    }
  }

  // Personio: <company>.jobs.personio.de|.com/job/<id>. Ids are Personio-wide numbers.
  const personio = host.match(/^([a-z0-9-]+)\.jobs\.personio\.(?:de|com)$/)?.[1];
  if (personio) {
    const m = path.match(/^\/job\/(\d+)/);
    if (m) return { canonicalUrl: `https://${personio}.jobs.personio.de/job/${m[1]}`, platform: "personio", platformId: m[1] };
  }

  const kept = [...url.searchParams.entries()]
    .filter(([k]) => !TRACKING_PARAMS.has(k.toLowerCase()) && !k.toLowerCase().startsWith("utm_"))
    .sort(([a], [b]) => a.localeCompare(b));
  const query = kept.length ? `?${new URLSearchParams(kept).toString()}` : "";
  return {
    canonicalUrl: `https://${host}${path}${query}`,
    ...(ghJid && /^\d+$/.test(ghJid) ? { platform: "greenhouse" as const, platformId: ghJid } : {}),
  };
}

function fold(s: string): string {
  return s
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase();
}

const COMPANY_SUFFIXES =
  /\b(incorporated|inc|llc|l\.l\.c|ltd|limited|pvt|private|plc|gmbh|ag|sa|bv|corp|corporation|co|company|pte)\b\.?/g;

export function normalizeCompanyName(name: string): string {
  return fold(name)
    .replace(/&/g, " and ")
    .replace(/\([^)]*\)/g, " ")
    .replace(COMPANY_SUFFIXES, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
}

const TITLE_REPLACEMENTS: [RegExp, string][] = [
  [/\bsr\b\.?/g, "senior"],
  [/\bjr\b\.?/g, "junior"],
  [/\bfull[\s-]?stack\b/g, "fullstack"],
  [/\bfront[\s-]?end\b/g, "frontend"],
  [/\bback[\s-]?end\b/g, "backend"],
  [/\bdev\b/g, "developer"],
  [/\bswe\b/g, "software engineer"],
  [/\bsde\b/g, "software engineer"],
];

export function normalizeTitle(title: string): string {
  let t = fold(title)
    .replace(/&/g, " and ")
    // Drop parentheticals and trailing location/workplace qualifiers.
    .replace(/\([^)]*\)|\[[^\]]*\]/g, " ")
    .replace(/\s+[-|–—,]\s*(remote|hybrid|on-?site|onsite|worldwide|anywhere)\b.*$/, " ");
  for (const [re, to] of TITLE_REPLACEMENTS) t = t.replace(re, to);
  return t.replace(/[^a-z0-9+#]+/g, " ").trim().replace(/\s+/g, " ");
}

const CITY_ALIASES: Record<string, string> = {
  bangalore: "bengaluru",
  gurgaon: "gurugram",
  bombay: "mumbai",
  "new delhi": "delhi",
  "nyc": "new york",
  "new york city": "new york",
  "sf": "san francisco",
  "bay area": "san francisco",
};

/**
 * A coarse location key for fingerprints: "remote", or the first place name.
 * "Bengaluru, Karnataka, India" and "Bangalore" both become "bengaluru".
 */
export function locationKey(location: string | null | undefined, workplaceType?: string | null): string {
  if (workplaceType === "remote") return "remote";
  if (!location) return "";
  const l = fold(location);
  if (/\b(remote|anywhere|worldwide|work from home|wfh)\b/.test(l) && !/\bhybrid\b/.test(l)) return "remote";
  const first = l.split(/[,/|;(]/)[0].replace(/[^a-z ]+/g, " ").trim().replace(/\s+/g, " ");
  return CITY_ALIASES[first] ?? first;
}

export function jobFingerprint(input: {
  companyName: string;
  title: string;
  location?: string | null;
  workplaceType?: string | null;
}): string {
  const key = [
    normalizeCompanyName(input.companyName),
    normalizeTitle(input.title),
    locationKey(input.location, input.workplaceType),
  ].join("|");
  return createHash("sha256").update(key).digest("hex");
}

export function domainFromUrl(input: string | null | undefined): string | null {
  if (!input) return null;
  try {
    return new URL(input).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return null;
  }
}
