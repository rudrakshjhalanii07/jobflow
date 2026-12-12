// Possible duplicates across jobs: the same opening found directly and
// through an agency, through several agencies, or on two sources whose
// fingerprints differ (a LinkedIn alert's "Full Stack Developer" and the
// board's "Full-Stack Engineer").
//
// Ingestion already folds exact repeats into one job (source id, canonical
// URL, fingerprint). This is the softer layer above it, and it only ever
// WARNS: jobs are never merged, and every job keeps its own source and agency
// details. Pure and deterministic; every match says why.

import { COUNTRIES, fold } from "@/lib/eligibility/geo";
import { canonicalizeJobUrl, locationKey, normalizeCompanyName, normalizeTitle } from "@/lib/ingestion/normalize";
import { detectAgency, type AgencySignal } from "./agency";

export type DuplicateCandidate = {
  id: string;
  title: string;
  companyName: string;
  location: string | null;
  workplaceType: string | null;
  source: string;
  externalId: string | null;
  canonicalUrl: string | null;
  applyUrl: string | null;
  sourceUrl: string | null;
  /** Optional: without it, matching uses title, company, place and links only. */
  description?: string | null;
};

export type DuplicateLevel = "likely" | "possible";

export type DuplicateMatch = {
  id: string;
  level: DuplicateLevel;
  reasons: string[];
};

// --- pieces -------------------------------------------------------------------

const SENIORITY = new Set(["senior", "junior", "lead", "staff", "principal", "intern", "internship", "associate", "head", "director", "manager", "i", "ii", "iii", "iv", "l1", "l2", "l3", "l4", "l5", "l6", "l7", "entry", "mid", "founding"]);
const FILLER = new Set(["a", "an", "the", "and", "of", "for", "with", "in", "to", "at", "on", "or", "role", "position", "opening", "job", "remote", "hybrid", "onsite", "india", "level"]);
const SYNONYMS: Record<string, string> = { developer: "engineer", programmer: "engineer", dev: "engineer", sde: "engineer", swe: "engineer", internship: "intern", mgr: "manager" };

/** A title's role words and seniority words, kept apart. */
export function titleParts(title: string): { role: Set<string>; seniority: Set<string> } {
  const role = new Set<string>();
  const seniority = new Set<string>();
  for (const raw of normalizeTitle(title).split(" ")) {
    const word = SYNONYMS[raw] ?? raw;
    if (!word || FILLER.has(word)) continue;
    if (SENIORITY.has(word)) seniority.add(word);
    else role.add(word);
  }
  return { role, seniority };
}

function jaccard<T>(a: Set<T>, b: Set<T>): number {
  if (a.size === 0 && b.size === 0) return 0;
  let shared = 0;
  for (const x of a) if (b.has(x)) shared++;
  return shared / (a.size + b.size - shared);
}

/** How alike two titles are (0–1), and whether their stated seniority disagrees. */
export function titleSimilarity(a: string, b: string): { score: number; seniorityDiffers: boolean } {
  const pa = titleParts(a);
  const pb = titleParts(b);
  const seniorityDiffers = pa.seniority.size > 0 && pb.seniority.size > 0 && jaccard(pa.seniority, pb.seniority) === 0;
  return { score: jaccard(pa.role, pb.role), seniorityDiffers };
}

const COUNTRY_NAMES = new Set([...COUNTRIES.values()].map((c) => fold(c.name)));

/** "same", "different", or "unknown" when either side is missing or only names a country. */
export function placeRelation(a: DuplicateCandidate, b: DuplicateCandidate): "same" | "different" | "unknown" {
  const ka = locationKey(a.location, a.workplaceType);
  const kb = locationKey(b.location, b.workplaceType);
  if (!ka || !kb) return "unknown";
  if (ka === kb) return "same";
  if (COUNTRY_NAMES.has(ka) || COUNTRY_NAMES.has(kb)) return "unknown";
  return "different";
}

/** Word 3-grams of a description, for comparing two postings' text. */
export function shingles(text: string): Set<string> {
  const words = fold(text).replace(/[^a-z0-9+# ]+/g, " ").split(/\s+/).filter(Boolean);
  const out = new Set<string>();
  for (let i = 0; i + 2 < words.length; i++) out.add(`${words[i]} ${words[i + 1]} ${words[i + 2]}`);
  return out;
}

const MIN_DESCRIPTION = 300;

function links(job: DuplicateCandidate): Set<string> {
  const out = new Set<string>();
  for (const u of [job.canonicalUrl, job.applyUrl, job.sourceUrl]) {
    const c = u ? canonicalizeJobUrl(u)?.canonicalUrl : null;
    if (c) out.add(c);
  }
  return out;
}

/**
 * Who the job is really for, as far as the posting says: the poster when it
 * reads as a direct posting, the named client when an agency posted it, and
 * nobody (unknown) when an agency keeps its client confidential.
 */
export function employerKey(job: DuplicateCandidate, agency: AgencySignal): string | null {
  if (agency.involvement === "agency") return agency.clientName ? normalizeCompanyName(agency.clientName) : null;
  return normalizeCompanyName(job.companyName) || null;
}

// --- matching -----------------------------------------------------------------

type Prepared = {
  job: DuplicateCandidate;
  agency: AgencySignal;
  employer: string | null;
  poster: string;
  links: Set<string>;
  text: Set<string> | null;
};

function prepare(job: DuplicateCandidate): Prepared {
  const agency = detectAgency({ title: job.title, description: job.description });
  const description = job.description?.trim() ?? "";
  return {
    job,
    agency,
    employer: employerKey(job, agency),
    poster: normalizeCompanyName(job.companyName),
    links: links(job),
    text: description.length >= MIN_DESCRIPTION ? shingles(description) : null,
  };
}

/** Compares two jobs. Returns null when they look like different openings. */
export function compareJobs(a: DuplicateCandidate, b: DuplicateCandidate): DuplicateMatch | null {
  return comparePrepared(prepare(a), prepare(b));
}

function comparePrepared(pa: Prepared, pb: Prepared): DuplicateMatch | null {
  const a = pa.job;
  const b = pb.job;
  if (a.id === b.id) return null;

  // Two listings on the same company's own board are separate openings by
  // that company's choice (one per team or city). Ingestion already merges
  // true repeats there.
  if (a.source === b.source && a.externalId && b.externalId && pa.poster === pb.poster && pa.agency.involvement !== "agency") return null;

  const reasons: string[] = [];
  const sharedLink = [...pa.links].some((l) => pb.links.has(l));
  if (sharedLink) reasons.push("Same apply link");

  const textScore = pa.text && pb.text ? jaccard(pa.text, pb.text) : null;
  if (textScore !== null && textScore >= 0.35) reasons.push(`Descriptions ${Math.round(textScore * 100)}% alike`);

  const title = titleSimilarity(a.title, b.title);
  const place = placeRelation(a, b);
  const sameEmployer = pa.employer !== null && pa.employer === pb.employer;
  const agencyInvolved = pa.agency.involvement === "agency" || pb.agency.involvement === "agency";
  const employerUnknown = pa.employer === null || pb.employer === null;

  if (title.score >= 0.5) reasons.push(normalizeTitle(a.title) === normalizeTitle(b.title) ? "Same title" : title.score === 1 ? "Same role" : "Similar title");
  if (sameEmployer) reasons.push(agencyInvolved ? "Agency's named client is the same employer" : "Same company");
  else if (agencyInvolved && employerUnknown) reasons.push("Agency posting with an undisclosed client");
  if (place === "same") reasons.push("Same place");
  if (title.seniorityDiffers) reasons.push("Different seniority");

  const titleOk = !title.seniorityDiffers && place !== "different";
  let level: DuplicateLevel | null = null;
  if (sharedLink || (textScore !== null && textScore >= 0.6)) level = "likely";
  else if (sameEmployer && titleOk && title.score >= 0.75) level = "likely";
  else if (sameEmployer && titleOk && title.score >= 0.5) level = "possible";
  // Across employers only when an agency is involved and the client could be
  // the other company: same role words, same place.
  else if (agencyInvolved && employerUnknown && titleOk && place === "same" && title.score >= 0.8) level = "possible";
  // Two different agencies posting one opening often reuse the client's text.
  else if (textScore !== null && textScore >= 0.35 && titleOk) level = "possible";

  return level ? { id: b.id, level, reasons } : null;
}

/**
 * First pass, on light rows (no descriptions): the jobs worth comparing in
 * full are those with a similar title or a shared link. Two postings of one
 * opening almost always share role words, so this keeps the description
 * load small.
 */
export function shortlist(target: DuplicateCandidate, others: DuplicateCandidate[], max = 50): string[] {
  const targetLinks = links(target);
  return others
    .filter((o) => o.id !== target.id)
    .map((o) => ({ id: o.id, score: [...links(o)].some((l) => targetLinks.has(l)) ? 2 : titleSimilarity(target.title, o.title).score }))
    .filter((o) => o.score >= 0.5)
    .sort((x, y) => y.score - x.score)
    .slice(0, max)
    .map((o) => o.id);
}

/** Jobs among `others` that may be the same opening as `target`, likeliest first. */
export function findDuplicates(target: DuplicateCandidate, others: DuplicateCandidate[], limit = 10): DuplicateMatch[] {
  const pt = prepare(target);
  const out: DuplicateMatch[] = [];
  for (const other of others) {
    const match = comparePrepared(pt, prepare(other));
    if (match) out.push(match);
  }
  const rank = (m: DuplicateMatch) => (m.level === "likely" ? 0 : 1);
  return out.sort((x, y) => rank(x) - rank(y) || y.reasons.length - x.reasons.length).slice(0, limit);
}
