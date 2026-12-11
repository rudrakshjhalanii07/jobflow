// Apply-link check for HN jobs. HN posts are not a list of open postings, so
// board closing (lib/collectors/closing.ts) can't tell when one is filled.
// Two signals can:
//
// 1. The HN post itself, through the official HN API: deleted, or edited to
//    say the role is filled ("[FILLED]", "no longer hiring", ...).
// 2. A link to one posting on an ATS (Greenhouse, Lever, Ashby, Workable,
//    Recruitee, Personio), asked of the ATS's own API or feed: the posting
//    no longer exists.
//
// Either one closes the job. A careers page or company site that answers
// 404/410 only flags the link as broken: a moved page says nothing about the
// role. A check that can't be made (network, robots.txt, 5xx) is "unknown"
// and changes nothing. The verdict rules are pure; `checkHnJob` fetches.

import { atsFromUrl, decodeEntities, isShortLink } from "./ats";
import { children, parseXml, textOf } from "@/lib/collectors/xml";
import { apiAllowedByRobots, fetchRedirect, fetchStatus, type WebContext } from "./web";

export type LinkVerdict = {
  verdict: "closed" | "link_broken" | "open" | "unknown";
  /** One sentence for the job page and the report. */
  reason: string;
  /** The URL the verdict rests on. */
  evidence?: string;
};

const HN_ITEM_API = (id: string) => `https://hacker-news.firebaseio.com/v0/item/${encodeURIComponent(id)}.json`;
const HN_ITEM_URL = (id: string) => `https://news.ycombinator.com/item?id=${encodeURIComponent(id)}`;
const USER_AGENT = "JobFlow (self-hosted job search CRM; checks apply links)";

/** Phrases that say a post's role is gone. Specific on purpose: "filled with" or "closed-source" must not match. */
const FILLED_PATTERNS: RegExp[] = [
  /\[\s*(filled|closed|no longer hiring)\s*\]/i,
  /\(\s*(filled|closed|no longer hiring)\s*\)/i,
  /^\W*(filled|closed)\s*([:\-–—|!.\]]|$)/i,
  /\b(update|edit)\s*:\s*(this\s+)?(role|position|job|roles|positions)?\s*(is\s+|are\s+|has\s+been\s+|have\s+been\s+)?(now\s+)?(filled|closed)\b/i,
  /\b(role|position|job|roles|positions)\s+(has|have)\s+(now\s+)?been\s+filled\b/i,
  /\b(role|position|roles|positions)\s+(is|are)\s+(now\s+)?(filled|closed)\b/i,
  /\bno longer (hiring|accepting applications|recruiting)\b/i,
  /\bwe(?:'re| are)\s+not\s+hiring\s+(any\s?more|anymore)\b/i,
  /\bhiring\s+(is\s+)?(now\s+)?closed\b/i,
];

/** The phrase in an HN post's text that says the role is gone, or null. Pure. */
export function filledPhrase(html: string | null | undefined): string | null {
  if (!html) return null;
  const text = decodeEntities(html.replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();
  for (const re of FILLED_PATTERNS) {
    const m = text.match(re);
    if (m) return m[0].trim();
  }
  return null;
}

/** Verdict from the HN API's answer for a post (its JSON, or null when the item doesn't exist). Pure. */
export function hnVerdict(id: string, item: unknown): LinkVerdict {
  const evidence = HN_ITEM_URL(id);
  if (item === null) return { verdict: "closed", reason: "The HN post no longer exists.", evidence };
  if (!item || typeof item !== "object") return { verdict: "unknown", reason: "HN answered in an unexpected shape." };
  const it = item as { deleted?: boolean; dead?: boolean; text?: string | null; title?: string | null };
  if (it.deleted) return { verdict: "closed", reason: "The HN post was deleted.", evidence };
  // A dead (flagged or auto-killed) post is hidden, but that alone doesn't mean the role is filled.
  const phrase = filledPhrase(it.text) ?? filledPhrase(it.title);
  if (phrase) return { verdict: "closed", reason: `The HN post now says "${phrase}".`, evidence };
  if (it.dead) return { verdict: "open", reason: "The HN post is hidden (flagged), but doesn't say the role is filled.", evidence };
  return { verdict: "open", reason: "The HN post is still up.", evidence };
}

export type AtsPosting = { type: "greenhouse" | "lever" | "ashby" | "workable" | "recruitee" | "personio"; slug: string; id: string; region?: "eu" };

/** One posting on an ATS, from its public URL; null for a board, a careers page or anything else. Pure. */
export function atsPostingFromUrl(input: string): AtsPosting | null {
  const ref = atsFromUrl(input);
  if (!ref) return null;
  let url: URL;
  try {
    url = new URL(input.trim());
  } catch {
    return null;
  }
  const parts = url.pathname.split("/").filter(Boolean);
  if (ref.type === "greenhouse") {
    const i = parts.indexOf("jobs");
    const id = (i >= 0 ? parts[i + 1] : undefined) ?? url.searchParams.get("gh_jid") ?? url.searchParams.get("token");
    return id && /^\d+$/.test(id) ? { type: "greenhouse", slug: ref.slug, id } : null;
  }
  if (ref.type === "workable") {
    const i = parts.indexOf("j");
    const id = i >= 0 ? parts[i + 1] : undefined;
    return id && /^[0-9A-Za-z]{6,}$/.test(id) ? { type: "workable", slug: ref.slug, id: id.toUpperCase() } : null;
  }
  if (ref.type === "recruitee") {
    // /o/<offer-slug>[/c/new]: the slug is the offer's id within the company.
    const id = parts[0] === "o" ? parts[1]?.toLowerCase() : undefined;
    return id && /^[a-z0-9-]+$/.test(id) ? { type: "recruitee", slug: ref.slug, id } : null;
  }
  if (ref.type === "personio") {
    const id = parts[0] === "job" ? parts[1] : undefined;
    return id && /^\d+$/.test(id) ? { type: "personio", slug: ref.slug, id } : null;
  }
  if (ref.type === "lever" || ref.type === "ashby") {
    const id = parts[1];
    return id && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)
      ? { type: ref.type, slug: ref.slug, id, ...(ref.region ? { region: ref.region } : {}) }
      : null;
  }
  return null;
}

/** Verdict for a careers page or company site from its HTTP status. Pure. */
export function pageVerdict(url: string, status: number | null): LinkVerdict {
  if (status === null) return { verdict: "unknown", reason: "The apply link couldn't be checked (network or robots.txt)." };
  if (status === 404 || status === 410) return { verdict: "link_broken", reason: `The apply link answers HTTP ${status}.`, evidence: url };
  if (status >= 200 && status < 400) return { verdict: "open", reason: "The apply link works.", evidence: url };
  return { verdict: "unknown", reason: `The apply link answered HTTP ${status}.` };
}

/** The verdict for a job: HN closing evidence wins, then the posting's, then a broken link. Pure. */
export function combine(hn: LinkVerdict, link: LinkVerdict | null): LinkVerdict {
  if (hn.verdict === "closed") return hn;
  if (link?.verdict === "closed") return link;
  if (link?.verdict === "link_broken") return link;
  if (hn.verdict === "unknown") return hn;
  return link && link.verdict === "unknown" ? { ...hn, reason: `${hn.reason} ${link.reason}` } : (link ?? hn);
}

export type LinkCheckContext = {
  fetch: typeof fetch;
  web: WebContext;
  timeoutMs: number;
  /** Ashby, Workable, Recruitee and Personio posting ids per board (key "type:slug"), fetched once per run. */
  ashbyBoards: Map<string, Promise<Set<string> | null>>;
};

async function getJson(url: string, ctx: LinkCheckContext): Promise<{ status: number; body: unknown } | null> {
  // Not allowed by robots.txt: the check can't be made ("unknown").
  if (!(await apiAllowedByRobots(url, ctx.fetch))) return null;
  try {
    const res = await ctx.fetch(url, {
      headers: { accept: "application/json", "user-agent": USER_AGENT },
      signal: AbortSignal.timeout(ctx.timeoutMs),
      cache: "no-store",
    });
    const body = res.ok ? await res.json().catch(() => undefined) : undefined;
    return { status: res.status, body };
  } catch {
    return null;
  }
}

/** A public XML feed's posting ids: Recruitee offer slugs, Personio position ids. Null when it can't be read. */
async function feedIds(p: AtsPosting, ctx: LinkCheckContext): Promise<Set<string> | null> {
  const url =
    p.type === "recruitee"
      ? `https://${encodeURIComponent(p.slug)}.recruitee.com/api/feeds/offers.xml`
      : `https://${encodeURIComponent(p.slug)}.jobs.personio.de/xml?language=en`;
  if (!(await apiAllowedByRobots(url, ctx.fetch))) return null;
  try {
    const res = await ctx.fetch(url, {
      headers: { accept: "application/xml, text/xml", "user-agent": USER_AGENT },
      signal: AbortSignal.timeout(ctx.timeoutMs),
      cache: "no-store",
    });
    if (res.status !== 200 || /html/i.test(res.headers.get("content-type") ?? "")) {
      await res.body?.cancel().catch(() => {});
      return null;
    }
    const root = parseXml(await res.text());
    if (root.name !== (p.type === "recruitee" ? "offers" : "workzag-jobs")) return null;
    const items = p.type === "recruitee" ? children(root, "offer").map((o) => textOf(o, "slug")?.toLowerCase()) : children(root, "position").map((o) => textOf(o, "id"));
    return new Set(items.filter((id): id is string => Boolean(id)));
  } catch {
    return null;
  }
}

async function postingVerdict(p: AtsPosting, url: string, ctx: LinkCheckContext): Promise<LinkVerdict> {
  const gone: LinkVerdict = { verdict: "closed", reason: `The ${label(p.type)} posting no longer exists.`, evidence: url };
  const open: LinkVerdict = { verdict: "open", reason: `The ${label(p.type)} posting is still listed.`, evidence: url };
  const unknown: LinkVerdict = { verdict: "unknown", reason: `${label(p.type)} couldn't be reached.` };

  if (p.type === "greenhouse") {
    const r = await getJson(`https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(p.slug)}/jobs/${p.id}`, ctx);
    return !r ? unknown : r.status === 404 || r.status === 410 ? gone : r.status === 200 ? open : unknown;
  }
  if (p.type === "lever") {
    const host = p.region === "eu" ? "api.eu.lever.co" : "api.lever.co";
    const r = await getJson(`https://${host}/v0/postings/${encodeURIComponent(p.slug)}/${p.id}`, ctx);
    return !r ? unknown : r.status === 404 ? gone : r.status === 200 ? open : unknown;
  }
  // Ashby, Workable, Recruitee and Personio have no per-posting endpoint JobFlow uses:
  // read the board once and look for the id.
  const boardKey = `${p.type}:${p.slug}`;
  let board = ctx.ashbyBoards.get(boardKey);
  if (!board && (p.type === "recruitee" || p.type === "personio")) {
    board = feedIds(p, ctx);
    ctx.ashbyBoards.set(boardKey, board);
  }
  if (!board) {
    const url =
      p.type === "workable"
        ? `https://apply.workable.com/api/v1/widget/accounts/${encodeURIComponent(p.slug)}`
        : `https://api.ashbyhq.com/posting-api/job-board/${encodeURIComponent(p.slug)}`;
    board = getJson(url, ctx).then((r) => {
      if (!r || r.status !== 200) return null;
      const jobs = (r.body as { jobs?: { id?: string; shortcode?: string }[] } | undefined)?.jobs;
      return Array.isArray(jobs) ? new Set(jobs.map((j) => (p.type === "workable" ? j.shortcode?.toUpperCase() : j.id)).filter((id): id is string => Boolean(id))) : null;
    });
    ctx.ashbyBoards.set(boardKey, board);
  }
  const ids = await board;
  return !ids ? unknown : ids.has(p.id) ? open : gone;
}

function label(type: AtsPosting["type"]) {
  return { greenhouse: "Greenhouse", lever: "Lever", ashby: "Ashby", workable: "Workable", recruitee: "Recruitee", personio: "Personio" }[type];
}

/** Check one HN job: its post, then its apply link unless that is the post itself. */
export async function checkHnJob(
  job: { external_id: string | null; apply_url: string | null },
  ctx: LinkCheckContext,
): Promise<{ hn: LinkVerdict; link: LinkVerdict | null; result: LinkVerdict }> {
  let hn: LinkVerdict = { verdict: "unknown", reason: "The job has no HN post id." };
  if (job.external_id) {
    const r = await getJson(HN_ITEM_API(job.external_id), ctx);
    // The HN API answers the JSON `null` for an item that doesn't exist; an unreadable body (undefined) is not that.
    hn =
      !r || r.status !== 200 || r.body === undefined
        ? { verdict: "unknown", reason: "HN couldn't be reached." }
        : hnVerdict(job.external_id, r.body);
  }

  let link: LinkVerdict | null = null;
  const url = job.apply_url;
  if (url && !/news\.ycombinator\.com\/item/.test(url) && /^https?:\/\//i.test(url)) {
    // A short link (grnh.se) is judged by the posting it points at.
    const target = isShortLink(url) ? await fetchRedirect(url, ctx.web) : url;
    if (!target) link = { verdict: "unknown", reason: "The short apply link couldn't be followed." };
    else {
      const posting = atsPostingFromUrl(target);
      if (posting) link = await postingVerdict(posting, target, ctx);
      else link = pageVerdict(target, (await fetchStatus(target, ctx.web))?.status ?? null);
    }
  }
  return { hn, link, result: combine(hn, link) };
}
