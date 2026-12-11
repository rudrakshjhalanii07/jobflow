// Recognising applicant-tracking-system (ATS) boards in URLs and HTML.
// Pure; tested in discovery.test.ts.

export type AtsType = "greenhouse" | "lever" | "ashby" | "workable" | "recruitee" | "personio";

const ATS_TYPES: readonly string[] = ["greenhouse", "lever", "ashby", "workable", "recruitee", "personio"];

/** One ATS board: enough to build a source config and a unique board key. */
export type AtsRef = { type: AtsType; slug: string; region?: "eu" };

/** `greenhouse:vercel`, `lever:eu:palantir`, `ashby:ramp`, `workable:sumble-inc`, `recruitee:bunq`, `personio:personio`. Unique per user. */
export function boardKey(ref: AtsRef): string {
  return [ref.type, ...(ref.region ? [ref.region] : []), ref.slug.toLowerCase()].join(":");
}

export function parseBoardKey(key: string): AtsRef | null {
  const parts = key.split(":");
  const type = parts[0] as AtsType;
  if (!ATS_TYPES.includes(type)) return null;
  if (parts.length === 3 && type === "lever" && parts[1] === "eu") return { type, region: "eu", slug: parts[2] };
  if (parts.length === 2 && parts[1]) return { type, slug: parts[1] };
  return null;
}

/** The public page a person would open for the board. */
export function boardUrl(ref: AtsRef): string {
  if (ref.type === "greenhouse") return `https://job-boards.greenhouse.io/${ref.slug}`;
  if (ref.type === "lever") return `https://jobs.${ref.region === "eu" ? "eu." : ""}lever.co/${ref.slug}`;
  if (ref.type === "workable") return `https://apply.workable.com/${ref.slug}/`;
  if (ref.type === "recruitee") return `https://${ref.slug}.recruitee.com/`;
  if (ref.type === "personio") return `https://${ref.slug}.jobs.personio.de/`;
  return `https://jobs.ashbyhq.com/${ref.slug}`;
}

/** A source_configs.config value for the board. */
export function boardConfig(ref: AtsRef, companyName: string): Record<string, string> {
  if (ref.type === "greenhouse") return { board: ref.slug, companyName };
  if (ref.type === "lever") return { site: ref.slug, companyName, ...(ref.region ? { region: ref.region } : {}) };
  if (ref.type === "workable") return { account: ref.slug, companyName };
  if (ref.type === "recruitee" || ref.type === "personio") return { company: ref.slug, companyName };
  return { org: ref.slug, companyName };
}

const SLUG = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;
/** Path words that are part of the ATS's own site, not a company board. */
const NOT_A_BOARD = new Set(["embed", "api", "v1", "jobs", "job", "j", "apply", "static", "assets", "careers", "search", "privacy", "login", "signin"]);
/** Workable subdomains that are Workable's own sites, not an account's legacy board. */
const WORKABLE_OWN = new Set(["www", "apply", "jobs", "help", "resources", "api", "careers", "status", "engineering", "developers", "app", "id", "blog"]);
/** Recruitee subdomains that are Recruitee's own sites (careers.recruitee.com redirects to "not hosted"). */
const RECRUITEE_OWN = new Set(["www", "app", "api", "docs", "support", "help", "careers", "blog", "status", "cdn", "assets", "partners", "marketplace", "academy"]);
/** Personio subdomains under jobs.personio.* that are Personio's own. */
const PERSONIO_OWN = new Set(["www", "api", "app", "assets", "static", "cdn"]);

function cleanSlug(s: string | null | undefined): string | null {
  if (!s) return null;
  const slug = decodeURIComponent(s).trim();
  if (!SLUG.test(slug) || NOT_A_BOARD.has(slug.toLowerCase())) return null;
  return slug;
}

/** The ATS board a URL points at (a board, a posting or an embed), or null. */
export function atsFromUrl(input: string): AtsRef | null {
  let url: URL;
  try {
    url = new URL(input.trim().replace(/^\/\//, "https://"));
  } catch {
    return null;
  }
  const host = url.hostname.toLowerCase().replace(/^www\./, "");
  const first = url.pathname.split("/").filter(Boolean)[0];

  if (host === "boards.greenhouse.io" || host === "job-boards.greenhouse.io" || host === "boards.eu.greenhouse.io" || host === "job-boards.eu.greenhouse.io") {
    // Embeds name the board in ?for=<board>: /embed/job_board?for=acme, /embed/job_board/js?for=acme.
    const slug = cleanSlug(url.searchParams.get("for")) ?? cleanSlug(first);
    return slug ? { type: "greenhouse", slug } : null;
  }
  if (host === "boards-api.greenhouse.io") {
    const m = url.pathname.match(/\/v1\/boards\/([^/]+)/);
    const slug = cleanSlug(m?.[1]);
    return slug ? { type: "greenhouse", slug } : null;
  }
  if (host === "jobs.lever.co" || host === "jobs.eu.lever.co") {
    const slug = cleanSlug(first);
    return slug ? { type: "lever", slug, ...(host === "jobs.eu.lever.co" ? { region: "eu" as const } : {}) } : null;
  }
  if (host === "api.lever.co" || host === "api.eu.lever.co") {
    const m = url.pathname.match(/\/v0\/postings\/([^/]+)/);
    const slug = cleanSlug(m?.[1]);
    return slug ? { type: "lever", slug, ...(host === "api.eu.lever.co" ? { region: "eu" as const } : {}) } : null;
  }
  if (host === "jobs.ashbyhq.com") {
    const slug = cleanSlug(first);
    return slug ? { type: "ashby", slug } : null;
  }
  if (host === "api.ashbyhq.com") {
    const m = url.pathname.match(/\/posting-api\/job-board\/([^/]+)/);
    const slug = cleanSlug(m?.[1]);
    return slug ? { type: "ashby", slug } : null;
  }
  // Workable: apply.workable.com/<account>[/j/<code>], the widget API, the
  // documented www.workable.com/api/accounts/<account>, or the legacy
  // <account>.workable.com. apply.workable.com/j/<code> names no account.
  if (host === "apply.workable.com") {
    const m = url.pathname.match(/^\/api\/v\d+\/widget\/accounts\/([^/]+)/);
    const slug = cleanSlug(m?.[1] ?? first);
    return slug ? { type: "workable", slug: slug.toLowerCase() } : null;
  }
  if (host === "workable.com") {
    const m = url.pathname.match(/^\/api\/accounts\/([^/]+)/);
    const slug = cleanSlug(m?.[1]);
    return slug ? { type: "workable", slug: slug.toLowerCase() } : null;
  }
  const sub = host.match(/^([a-z0-9-]+)\.workable\.com$/)?.[1];
  if (sub && !WORKABLE_OWN.has(sub)) {
    const slug = cleanSlug(sub);
    return slug ? { type: "workable", slug } : null;
  }
  // Recruitee: <company>.recruitee.com[/o/<offer>], the feed or the careers API.
  // A company on its own domain (careers.bunq.com) is only recognised when a
  // page links its recruitee.com address.
  const recruitee = host.match(/^([a-z0-9-]+)\.recruitee\.com$/)?.[1];
  if (recruitee && !RECRUITEE_OWN.has(recruitee)) {
    const slug = cleanSlug(recruitee);
    return slug ? { type: "recruitee", slug } : null;
  }
  // Personio: <company>.jobs.personio.de|.com[/job/<id>], or the /xml feed.
  const personio = host.match(/^([a-z0-9-]+)\.jobs\.personio\.(?:de|com)$/)?.[1];
  if (personio && !PERSONIO_OWN.has(personio)) {
    const slug = cleanSlug(personio);
    return slug ? { type: "personio", slug } : null;
  }
  return null;
}

/**
 * An ATS's own link shortener: grnh.se is Greenhouse's. It redirects to one
 * posting, on the Greenhouse board or on the company's own careers page, so
 * the board (or the company site) is only known after following it.
 */
export function isShortLink(input: string): boolean {
  try {
    const url = new URL(input.trim());
    return /^(www\.)?grnh\.se$/i.test(url.hostname) && /^\/[A-Za-z0-9]{4,}\/?$/.test(url.pathname);
  } catch {
    return false;
  }
}

export function isAtsUrl(input: string): boolean {
  return atsFromUrl(input) !== null;
}

/** Undo the HTML escaping found in attribute values and HN text (`&#x2F;`). */
export function decodeEntities(s: string): string {
  return s
    .replace(/&#x([0-9a-f]+);/gi, (_, h: string) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d: string) => String.fromCodePoint(parseInt(d, 10)))
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&");
}

/** Every http(s) URL in a piece of HTML: href/src attributes and bare text. */
export function urlsInHtml(html: string, base?: string): string[] {
  const found = new Set<string>();
  const add = (raw: string) => {
    const value = decodeEntities(raw).trim();
    if (!value || value.startsWith("#") || /^(mailto|tel|javascript|data):/i.test(value)) return;
    try {
      const url = base ? new URL(value, base) : new URL(value);
      if (url.protocol === "http:" || url.protocol === "https:") found.add(url.href);
    } catch {
      // not a URL
    }
  };
  for (const m of html.matchAll(/\b(?:href|src|data-src|data-url)\s*=\s*(?:"([^"]*)"|'([^']*)')/gi)) add(m[1] ?? m[2] ?? "");
  for (const m of decodeEntities(html).matchAll(/https?:\/\/[^\s"'<>()\\]+/gi)) add(m[0].replace(/[.,;:!?]+$/, ""));
  return [...found];
}

/** Distinct ATS boards referenced anywhere in some HTML (links, embeds, scripts). */
export function atsRefsInHtml(html: string, base?: string): AtsRef[] {
  const refs = new Map<string, AtsRef>();
  for (const url of urlsInHtml(html, base)) {
    const ref = atsFromUrl(url);
    if (ref) refs.set(boardKey(ref), ref);
  }
  // Script embeds that build the URL in code: Grnhse.Settings / "for=acme".
  for (const m of html.matchAll(/greenhouse\.io\/embed\/job_board(?:\/js)?\?for=([A-Za-z0-9._-]+)/gi)) {
    const ref: AtsRef = { type: "greenhouse", slug: m[1] };
    refs.set(boardKey(ref), ref);
  }
  return [...refs.values()];
}

/** Lowercase letters and digits only, for comparing names with slugs. */
export function compact(s: string): string {
  return s
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/\b(inc|llc|ltd|limited|gmbh|se|sa|ag|bv|plc|pte|pvt|corp|corporation|co|company|technologies|technology|labs|hq|ai|io|app|the)\b/g, "")
    .replace(/[^a-z0-9]/g, "");
}

/**
 * Does a board slug (or a board's own name) name the same company as the
 * lead? Exact after compaction, or one contains the other when the shorter
 * is at least 4 characters ("acmehq" / "Acme").
 */
export function namesMatch(a: string, b: string): boolean {
  const x = compact(a);
  const y = compact(b);
  if (!x || !y) return false;
  if (x === y) return true;
  const [short, long] = x.length <= y.length ? [x, y] : [y, x];
  return short.length >= 4 && long.includes(short);
}

/** Slugs to try for a company with no known board (fallback only; results go to review). */
export function slugGuesses(name: string, domain?: string | null): string[] {
  const out = new Set<string>();
  const c = name.toLowerCase().replace(/\(.*?\)/g, "").replace(/[^a-z0-9]/g, "");
  if (c.length >= 3) out.add(c);
  const dashed = name
    .toLowerCase()
    .replace(/\(.*?\)/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
  if (dashed.length >= 3) out.add(dashed);
  const label = domain?.replace(/^www\./, "").split(".")[0];
  if (label && label.length >= 3) out.add(label.toLowerCase());
  return [...out].slice(0, 3);
}
