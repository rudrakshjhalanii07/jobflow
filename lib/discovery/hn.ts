// Hacker News hiring posts, read through the public Algolia HN API (no key):
// the monthly "Ask HN: Who is hiring?" thread (each top-level comment is one
// company's post) and HN job stories (YC companies). Each post becomes a job
// and a company lead. Parsing is pure; tested in discovery.test.ts.

import type { WorkplaceType } from "@/lib/domain";
import { htmlToText } from "@/lib/ingestion/infer";
import type { NormalizedJobInput } from "@/lib/ingestion/schema";
import { atsFromUrl, boardKey, decodeEntities, isShortLink, urlsInHtml, type AtsRef } from "./ats";
import type { CompanyLead } from "./types";

export const HN_ITEM_URL = (id: number | string) => `https://news.ycombinator.com/item?id=${id}`;

/** Hosts that are never a company's own site (ATS, short links, job boards, hosting, news). */
const NOT_COMPANY_HOSTS =
  /(^|\.)(grnh\.se|deel\.com|indeed\.com|myworkdaysite\.com|pastebin\.com|ycombinator\.com|github\.com|gitlab\.com|linkedin\.com|twitter\.com|x\.com|wellfound\.com|angel\.co|google\.com|forms\.gle|calendly\.com|notion\.site|notion\.so|medium\.com|substack\.com|youtube\.com|youtu\.be|bit\.ly|typeform\.com|tally\.so|airtable\.com|workable\.com|bamboohr\.com|recruitee\.com|breezy\.hr|jobvite\.com|smartrecruiters\.com|myworkdayjobs\.com|icims\.com|rippling\.com|dover\.com|homerun\.co|teamtailor\.com|personio\.de|personio\.com|join\.com|crunchbase\.com|techcrunch\.com|arxiv\.org|wikipedia\.org|apple\.com|discord\.gg|discord\.com|t\.me|loom\.com|docsend\.com)$/i;

const ROLE_WORD =
  /\b(engineer|engineering|developer|dev|programmer|architect|sre|devops|founding|cto|scientist|designer|lead|manager|intern|roles?|positions?|hiring|swe|full[\s-]?stack|front[\s-]?end|back[\s-]?end|mobile|android|ios|staff|principal|head of)\b/i;
const WORKPLACE_WORD = /\b(remote|on[\s-]?site|onsite|hybrid|in[\s-]?office|wfh|anywhere|worldwide)\b/i;
const EMPLOYMENT_WORD = /\b(full[\s-]?time|part[\s-]?time|contract(or)?|freelance|intern(ship)?s?|permanent|fte|visa)\b/i;
const MONEY = /[$€£¥₹]|\b\d+\s?k\b|\b(salary|equity|usd|eur|gbp)\b/i;
const EMAIL = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g;

/** A company's tag in a header: "(YC W21)", "YC'25", "(Series B)", "(Sequoia-backed)". */
const COMPANY_TAG = /\s*(\((?:[^)]*)\)|\bYC\s*[A-Z]?['’]?\d{2}\b|\[[^\]]*\])/g;

export type HnPost = {
  id: number;
  author: string | null;
  createdAt: string;
  /** Raw HN HTML. */
  html: string;
  /** Present for job stories. */
  title?: string;
  url?: string | null;
  kind: "whoishiring" | "job_story";
};

export type ParsedPost = {
  company: string;
  title: string;
  location?: string;
  workplaceType?: WorkplaceType;
  text: string;
  urls: string[];
  ats: AtsRef[];
  /** ATS short links (grnh.se), followed by the resolver. */
  shortLinks: string[];
  website?: string;
  emails: string[];
};

function hostOf(url: string): string | null {
  try {
    return new URL(url).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return null;
  }
}

export function isCompanySite(url: string): boolean {
  const host = hostOf(url);
  return Boolean(host) && !atsFromUrl(url) && !NOT_COMPANY_HOSTS.test(host!) && !/news\.ycombinator\.com$/.test(host!);
}

/** "Mastra YC'25", "*Thinkwell Is Hiring: AI Engineers", "Shepherd (Series B)" -> the bare name. */
export function cleanCompanyName(raw: string): string {
  let s = decodeEntities(raw).replace(/^[\s*_#>-]+|[\s*_]+$/g, "");
  s = s.split(/\s+(?:is|are)\s+hiring\b/i)[0];
  s = s.split(/\s+[-–—:]\s+/)[0];
  s = s.replace(COMPANY_TAG, " ").replace(/\s+/g, " ").trim();
  // A URL used as the name: "acme.com" -> "acme.com" (kept; namesMatch compacts it).
  return s.slice(0, 120);
}

/** The first line of a "Who is hiring" post: "Company | Role | Location | ...". */
function headerOf(html: string): string {
  const first = html.split(/<p>/i)[0];
  return decodeEntities(first.replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();
}

function workplaceFrom(text: string): WorkplaceType | undefined {
  if (/\bremote\b|\banywhere\b|\bworldwide\b|\bwfh\b/i.test(text)) return "remote";
  if (/\bhybrid\b/i.test(text)) return "hybrid";
  if (/\bon[\s-]?site\b|\bin[\s-]?office\b/i.test(text)) return "onsite";
  return undefined;
}

/** Header segments are short; a long last one has the post's prose run into it. */
function trimSegment(s: string): string {
  const t = s.trim();
  if (t.length <= 80) return t;
  const cut = t.slice(0, 80);
  return cut.slice(0, Math.max(cut.lastIndexOf(" "), 20)).trim();
}

/**
 * Read one "Who is hiring" comment. Returns null for posts that don't follow
 * the thread's "Company | Role | Location" convention (replies, meta posts).
 */
export function parseWhoIsHiring(post: HnPost): ParsedPost | null {
  const header = headerOf(post.html);
  if (!header.includes("|")) return null;
  const segments = header.split("|").map(trimSegment).filter(Boolean);
  if (segments.length < 2) return null;

  const company = cleanCompanyName(segments[0]);
  if (!company || company.length < 2) return null;
  const rest = segments.slice(1);

  const isLocation = (s: string) => WORKPLACE_WORD.test(s) || /\b[A-Z][a-z]+,\s*[A-Z]{2}\b/.test(s) || /\b(US|USA|UK|EU|EMEA|APAC|AMER|LATAM|India|Canada|Europe|Germany|London|Berlin|NYC|SF|Bay Area|San Francisco|New York|Bangalore|Bengaluru|Singapore|Tokyo|Toronto|Remote)\b/.test(s);
  const roles = rest.filter((s) => ROLE_WORD.test(s) && !isLocation(s) && !MONEY.test(s));
  const locations = rest.filter((s) => isLocation(s) && !MONEY.test(s) && !(ROLE_WORD.test(s) && !WORKPLACE_WORD.test(s) && s.split(" ").length > 3));
  const leftovers = rest.filter((s) => !roles.includes(s) && !locations.includes(s) && !EMPLOYMENT_WORD.test(s) && !MONEY.test(s) && !/^https?:/i.test(s));

  const title = (roles[0] ?? leftovers.find((s) => s.length <= 60 && !/https?:|www\./i.test(s)) ?? "Open roles").replace(/[*_]+/g, "").trim();
  const location = locations.length ? locations.join(", ") : undefined;

  return finishParse(post, company, title, location, workplaceFrom(locations.join(" ") || header));
}

/** "QuestDB (YC S20) Is Hiring a Core Database Engineer" -> company and role. */
export function parseJobStory(post: HnPost): ParsedPost | null {
  const title = decodeEntities(post.title ?? "").trim();
  const m = title.match(/^(.*?)\s+(?:is|are)\s+hiring\b[:\s]*(?:an?\s+|the\s+)?(.*)$/i);
  if (!m) return null;
  const company = cleanCompanyName(m[1]);
  if (!company) return null;
  const role = m[2].replace(/\s+to\s+.*$/i, "").trim() || "Open roles";
  const where = role.match(/\(([^)]+)\)\s*$/)?.[1];
  const html = [post.url ? `<a href="${post.url}">${post.url}</a>` : "", post.html].filter(Boolean).join("<p>");
  return finishParse({ ...post, html }, company, role.replace(/\s*\([^)]*\)\s*$/, "") || role, where, where ? workplaceFrom(where) : undefined);
}

function finishParse(post: HnPost, company: string, title: string, location: string | undefined, workplaceType: WorkplaceType | undefined): ParsedPost {
  // HN escapes with hex entities (&#x2F;), which htmlToText leaves alone.
  const text = decodeEntities(htmlToText(post.html.replace(/<p>/gi, "\n\n")));
  const urls = urlsInHtml(post.html);
  const ats = new Map<string, AtsRef>();
  for (const u of urls) {
    const ref = atsFromUrl(u);
    if (ref) ats.set(boardKey(ref), ref);
  }
  const shortLinks = [...new Set(urls.filter(isShortLink))].slice(0, 5);
  const website = urls.find(isCompanySite);
  const emails = [...new Set((text.match(EMAIL) ?? []).map((e) => e.toLowerCase()))].filter((e) => !/\.(png|jpe?g|gif|svg|webp)$/.test(e));
  return { company, title: title.slice(0, 300), location, workplaceType, text, urls, ats: [...ats.values()], shortLinks, website, emails };
}

export function parsePost(post: HnPost): ParsedPost | null {
  return post.kind === "job_story" ? parseJobStory(post) : parseWhoIsHiring(post);
}

/** The job stored for a post: the HN post is the listing, the ATS posting (if linked) is where to apply. */
export function postToJob(post: HnPost, parsed: ParsedPost): NormalizedJobInput {
  const atsPosting = parsed.urls.find((u) => atsFromUrl(u) && /\/(jobs?\/)?[0-9a-f-]{6,}|\/jobs\/\d+/i.test(new URL(u).pathname));
  const careers = parsed.urls.find((u) => isCompanySite(u) && /career|jobs|join|hiring|apply|work-with-us/i.test(u));
  return {
    source: "hn",
    externalId: String(post.id),
    title: parsed.title,
    companyName: parsed.company,
    companyWebsite: parsed.website ? originOf(parsed.website) : undefined,
    description: parsed.text,
    sourceUrl: HN_ITEM_URL(post.id),
    // The company's own link, as written: a posting, then a short link to one, then its careers page.
    applyUrl: atsPosting ?? parsed.shortLinks[0] ?? careers ?? post.url ?? HN_ITEM_URL(post.id),
    location: parsed.location,
    workplaceType: parsed.workplaceType,
    publishedAt: post.createdAt,
    metadata: {
      hn_kind: post.kind,
      ...(post.author ? { hn_author: post.author } : {}),
      ...(parsed.ats.length ? { ats_boards: parsed.ats.map(boardKey) } : {}),
    },
    raw: { id: post.id, author: post.author, created_at: post.createdAt, kind: post.kind, url: post.url ?? null },
  };
}

export function postToLead(post: HnPost, parsed: ParsedPost): CompanyLead {
  return {
    name: parsed.company,
    website: parsed.website ? originOf(parsed.website) : undefined,
    ats: parsed.ats,
    ...(parsed.shortLinks.length ? { shortLinks: parsed.shortLinks } : {}),
    evidenceUrl: HN_ITEM_URL(post.id),
    source: "hn",
    // A "Who is hiring" comment is written by the company's people (the
    // thread's rules); a job story is submitted by YC for the company.
    postedByCompany: true,
    contacts: { author: post.kind === "whoishiring" ? (post.author ?? undefined) : undefined, emails: parsed.emails },
  };
}

function originOf(url: string): string {
  try {
    return new URL(url).origin;
  } catch {
    return url;
  }
}
