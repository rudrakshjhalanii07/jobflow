// Careers-page discovery: from a company's own site to the ATS board it
// links or embeds. Reads at most a homepage and two careers pages (plus the
// common /careers and /jobs paths when nothing links to them), robots.txt
// respected.

import { atsFromUrl, atsRefsInHtml, boardKey, decodeEntities, type AtsRef } from "./ats";
import { fetchPage, type WebContext } from "./web";

export type CareersScan = {
  boards: AtsRef[];
  /** The page each board was found on, by board key (company-domain evidence). */
  foundOn: Map<string, string>;
  pagesRead: string[];
  notes: string[];
};

const CAREERS_TEXT = /\b(careers?|jobs|join (us|the team|our team)|work (with|at) us|we'?re hiring|open (roles|positions)|hiring)\b/i;
const CAREERS_PATH = /\/(careers?|jobs|join|join-us|work-with-us|hiring|open-roles|positions)(\/|$|\?|#)/i;

/** Same company: same registrable-ish domain (last two labels), so careers.acme.com counts for acme.com. */
export function sameSite(a: string, b: string): boolean {
  const base = (h: string) => h.toLowerCase().replace(/^www\./, "").split(".").slice(-2).join(".");
  try {
    return base(new URL(a).hostname) === base(new URL(b).hostname);
  } catch {
    return false;
  }
}

/** Links on a page that look like the way to its careers page, best first. Pure. */
export function careersLinks(html: string, pageUrl: string): string[] {
  const scored: { url: string; score: number }[] = [];
  for (const m of html.matchAll(/<a\b[^>]*?\bhref\s*=\s*(?:"([^"]*)"|'([^']*)')[^>]*>([\s\S]*?)<\/a>/gi)) {
    const href = decodeEntities(m[1] ?? m[2] ?? "").trim();
    if (!href || href.startsWith("#") || /^(mailto|tel|javascript):/i.test(href)) continue;
    let url: URL;
    try {
      url = new URL(href, pageUrl);
    } catch {
      continue;
    }
    if (url.protocol !== "https:" && url.protocol !== "http:") continue;
    const text = decodeEntities(m[3].replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();
    let score = 0;
    if (CAREERS_PATH.test(url.pathname)) score += 2;
    if (CAREERS_TEXT.test(text)) score += 2;
    if (/^careers?\.|^jobs\./i.test(url.hostname)) score += 2;
    if (score === 0) continue;
    if (!sameSite(url.href, pageUrl) && !atsFromUrl(url.href)) continue;
    url.hash = "";
    scored.push({ url: url.href, score });
  }
  const seen = new Set<string>();
  return scored
    .sort((a, b) => b.score - a.score)
    .map((s) => s.url)
    .filter((u) => (seen.has(u) ? false : (seen.add(u), true)));
}

export async function scanCompanySite(website: string, ctx: WebContext, maxCareersPages = 2): Promise<CareersScan> {
  const scan: CareersScan = { boards: [], foundOn: new Map(), pagesRead: [], notes: [] };
  const keyed = new Map<string, AtsRef>();
  const record = (refs: AtsRef[], on: string) => {
    for (const r of refs) {
      const k = boardKey(r);
      if (!keyed.has(k)) {
        keyed.set(k, r);
        scan.foundOn.set(k, on);
      }
    }
  };

  let home: URL;
  try {
    home = new URL(website);
  } catch {
    scan.notes.push("Website is not a valid URL");
    return scan;
  }

  const first = await fetchPage(home.origin + "/", ctx);
  if (!first.page) {
    scan.notes.push(`Homepage not read (${first.blocked})`);
  } else {
    scan.pagesRead.push(first.page.url);
    record(atsRefsInHtml(first.page.html, first.page.url), first.page.url);
  }

  let candidates = first.page ? careersLinks(first.page.html, first.page.url) : [];
  // Careers links that are themselves ATS boards need no fetch.
  for (const c of candidates) {
    const ref = atsFromUrl(c);
    if (ref) record([ref], first.page?.url ?? home.href);
  }
  candidates = candidates.filter((c) => !atsFromUrl(c));
  if (keyed.size === 0 && candidates.length === 0) candidates = [`${home.origin}/careers`, `${home.origin}/jobs`];

  for (const url of candidates.slice(0, maxCareersPages)) {
    if (keyed.size > 0) break;
    const res = await fetchPage(url, ctx);
    if (!res.page) {
      scan.notes.push(`${new URL(url).pathname} not read (${res.blocked})`);
      continue;
    }
    scan.pagesRead.push(res.page.url);
    // A careers link that redirects to the ATS lands on the board itself.
    const landed = atsFromUrl(res.page.url);
    if (landed) record([landed], url);
    record(atsRefsInHtml(res.page.html, res.page.url), res.page.url);
  }

  scan.boards = [...keyed.values()];
  if (scan.boards.length === 0) scan.notes.push("No Greenhouse, Lever, Ashby, Workable, Recruitee or Personio board found on the site");
  return scan;
}
