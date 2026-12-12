import { TECHNOLOGIES } from "@/lib/matching/dictionary";
import { detectTechnologies } from "@/lib/matching/extract";
import { countryName } from "@/lib/eligibility/geo";
import { entryLabel, type ExperienceEntry } from "./experience";

// Grounding: a deterministic check that a draft says nothing your experience
// library (and your own profile settings) doesn't support. It never rewrites
// anything and never "fixes" a claim; it lists what it can't trace so you
// decide. It can't prove a sentence true, only flag what has no source:
//
//   block  unfilled [[placeholders]], numbers that appear nowhere in your
//          facts, technologies no entry mentions, more years of experience
//          than your profile says, résumé quotes no longer in the library
//   warn   a named organisation the check can't find in your facts or the job
//
// Technologies count only from experience entries (the profile's stack is a
// search preference, not a claim). Profile settings that are facts you typed
// (name, location, links, salary, years, where you may work) and answers you
// approved in your library count for numbers and names.

export const GROUNDING_VERSION = 1;

export type GroundingIssue = {
  level: "block" | "warn";
  kind: "placeholder" | "number" | "technology" | "years" | "organization" | "stale_quote" | "missing_entry";
  text: string;
  message: string;
};
export type Grounding = { version: number; ok: boolean; issues: GroundingIssue[]; checkedAt: string };

export type ProfileFacts = {
  full_name?: string | null;
  headline?: string | null;
  location?: string | null;
  summary?: string | null;
  years_experience?: number | null;
  linkedin_url?: string | null;
  github_url?: string | null;
  portfolio_url?: string | null;
  salary_min?: number | null;
  salary_currency?: string | null;
  salary_period?: string | null;
  residence_country?: string | null;
  work_authorized_countries?: string[] | null;
};

/** What the draft is for. Its names and numbers may be mentioned; its stack may not be claimed. */
export type JobContext = {
  title?: string | null;
  companyName?: string | null;
  employerName?: string | null;
  agencyName?: string | null;
};

export type Corpus = {
  text: string; // folded, for name lookups
  numbers: Set<string>;
  technologies: Set<string>;
  yearsExperience: number | null;
  contextText: string;
  contextNumbers: Set<string>;
};

const fold = (s: string) => s.normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\s+/g, " ");

const NUMBER = /(?<![A-Za-z0-9.])\d+(?:[.,]\d+)*/g;
function numbersIn(text: string): string[] {
  return [...text.matchAll(NUMBER)].map((m) => normalizeNumber(m[0]));
}
function normalizeNumber(n: string): string {
  // 1,20,000 and 120,000 and 120000 are the same number; 2.5 stays 2.5.
  const plain = n.replace(/,(?=\d{2,3}(?:\D|$))/g, "").replace(/,/g, "");
  return String(Number(plain)) === "NaN" ? plain : String(Number(plain));
}

function technologiesIn(text: string): string[] {
  return detectTechnologies({ title: "", description: text }, TECHNOLOGIES).map((t) => t.slug);
}

const ALIASES = new Map<string, string>();
for (const t of TECHNOLOGIES) {
  ALIASES.set(t.label.toLowerCase(), t.slug);
  for (const p of t.patterns) for (const a of p.aliases) if (!ALIASES.has(a.toLowerCase())) ALIASES.set(a.toLowerCase(), t.slug);
}

/**
 * The dictionary slugs a technology you listed stands for. An item of a list
 * is a technology by definition, so "Go" counts here though prose needs more
 * context for it; anything else falls back to detection ("React and Redux").
 */
export function resolveTechnology(name: string): string[] {
  const exact = ALIASES.get(name.trim().toLowerCase());
  return exact ? [exact] : technologiesIn(name);
}

/** Technologies in text, plus whole items of a comma list that name one exactly. */
export function technologiesOf(text: string, listed: string[] = []): Set<string> {
  return new Set([...technologiesIn(text), ...listed.flatMap(resolveTechnology)]);
}

export function entryText(e: Pick<ExperienceEntry, "title" | "organization" | "location" | "summary" | "highlights" | "technologies" | "start_date" | "end_date" | "url">): string {
  return [e.title, e.organization, e.location, e.summary, ...e.highlights, e.technologies.join(", "), e.start_date, e.end_date, e.url].filter(Boolean).join("\n");
}

/**
 * `vouched` is text you approved yourself, such as approved answers in your
 * library ("30 days" notice). It counts for numbers and names, never for
 * technologies: a technology claim has to come from an experience entry.
 */
export function buildCorpus(entries: ExperienceEntry[], profile: ProfileFacts | null, job: JobContext | null = null, vouched: string[] = []): Corpus {
  const p = profile ?? {};
  const profileText = [
    p.full_name,
    p.headline,
    p.location,
    p.summary,
    p.years_experience != null ? String(p.years_experience) : null,
    p.linkedin_url,
    p.github_url,
    p.portfolio_url,
    p.salary_min != null ? String(p.salary_min) : null,
    p.salary_currency,
    p.residence_country ? countryName(p.residence_country) : null,
    ...(p.work_authorized_countries ?? []).map(countryName),
  ]
    .filter(Boolean)
    .join("\n");
  const libraryText = entries.map(entryText).join("\n\n");
  const all = `${libraryText}\n${profileText}\n${vouched.join("\n")}`;
  const contextText = [job?.title, job?.companyName, job?.employerName, job?.agencyName].filter(Boolean).join("\n");
  return {
    text: fold(all),
    numbers: new Set(numbersIn(all)),
    technologies: technologiesOf(libraryText, entries.flatMap((e) => e.technologies)),
    yearsExperience: p.years_experience ?? null,
    contextText: fold(contextText),
    contextNumbers: new Set(numbersIn(contextText)),
  };
}

const PLACEHOLDER = /\[\[([^\]]*)\]\]/g;
const YEARS = /(?<![A-Za-z0-9.])(\d+(?:\.\d+)?)\s*\+?\s*(?:years?|yrs?)\b/gi;
// "at Example Co", "with Acme Labs", "joined Foo" — a capitalised run after a
// preposition that usually introduces an organisation.
// A name stays on one line and ends at a sentence break ("Acme Materials.
// Some…" is "Acme Materials").
const ORGANIZATION = /\b(?:at|with|joined|for)[ \t]+((?:[A-Z][\w&.'-]*)(?:[ \t]+(?:[A-Z][\w&.'-]*|of|&|and)){0,4})/g;
const NOT_NAMES = new Set(["i", "a", "an", "the", "my", "our", "your", "this", "that", "it", "me", "us", "you", "them", "any", "all", "some", "each", "every"]);

export function checkText(draft: string, corpus: Corpus, now = new Date()): Grounding {
  const issues: GroundingIssue[] = [];
  const add = (i: GroundingIssue) => {
    if (!issues.some((x) => x.kind === i.kind && x.text.toLowerCase() === i.text.toLowerCase())) issues.push(i);
  };

  for (const m of draft.matchAll(PLACEHOLDER)) {
    add({ level: "block", kind: "placeholder", text: m[0], message: `Still to write: ${m[1].replace(/^write:\s*/i, "").trim() || "this part"}` });
  }
  const text = draft.replace(PLACEHOLDER, " ");

  const yearsClaimed = new Set<string>();
  for (const m of text.matchAll(YEARS)) {
    const n = Number(m[1]);
    if (corpus.yearsExperience != null && n > corpus.yearsExperience && !corpus.numbers.has(normalizeNumber(m[1]))) {
      add({ level: "block", kind: "years", text: m[0].trim(), message: `Your profile says ${corpus.yearsExperience} years of experience` });
      yearsClaimed.add(normalizeNumber(m[1]));
    } else if (corpus.yearsExperience != null && n <= corpus.yearsExperience) {
      yearsClaimed.add(normalizeNumber(m[1])); // within what your profile states
    }
  }

  for (const raw of text.match(NUMBER) ?? []) {
    const n = normalizeNumber(raw);
    if (yearsClaimed.has(n) || corpus.numbers.has(n) || corpus.contextNumbers.has(n)) continue;
    add({ level: "block", kind: "number", text: raw, message: `${raw} isn't in your experience library or profile` });
  }

  for (const slug of technologiesIn(text)) {
    if (corpus.technologies.has(slug)) continue;
    const label = TECHNOLOGIES.find((t) => t.slug === slug)?.label ?? slug;
    add({ level: "block", kind: "technology", text: label, message: `No experience entry mentions ${label}` });
  }

  for (const m of text.matchAll(ORGANIZATION)) {
    const name = m[1].split(/[.!?][ \t]/)[0].replace(/\s+(?:of|and|&)$/, "").replace(/[.,;:]+$/, "").trim();
    const folded = fold(name);
    if (!name || NOT_NAMES.has(folded) || folded.length < 2) continue;
    if (corpus.text.includes(folded) || corpus.contextText.includes(folded)) continue;
    if (technologiesIn(name).length) continue; // a technology, checked above
    add({ level: "warn", kind: "organization", text: name, message: `“${name}” isn't in your experience library or this job` });
  }

  return { version: GROUNDING_VERSION, ok: !issues.some((i) => i.level === "block"), issues, checkedAt: now.toISOString() };
}

/** Résumé quotes: each chosen highlight must still be in its entry, word for word. */
export function checkQuotes(
  selection: { entryId: string; highlights: string[] }[],
  entries: ExperienceEntry[],
): GroundingIssue[] {
  const byId = new Map(entries.map((e) => [e.id, e]));
  const issues: GroundingIssue[] = [];
  for (const s of selection) {
    const entry = byId.get(s.entryId);
    if (!entry) {
      issues.push({ level: "block", kind: "missing_entry", text: s.entryId, message: "An entry this résumé uses was deleted from your library" });
      continue;
    }
    for (const h of s.highlights) {
      if (!entry.highlights.includes(h)) {
        issues.push({ level: "block", kind: "stale_quote", text: h, message: `No longer in “${entryLabel(entry)}” — it was edited or removed` });
      }
    }
  }
  return issues;
}

export function mergeGrounding(a: Grounding, extra: GroundingIssue[]): Grounding {
  const issues = [...extra, ...a.issues];
  return { ...a, issues, ok: !issues.some((i) => i.level === "block") };
}

export function blocking(g: Grounding | null | undefined): GroundingIssue[] {
  return (g?.issues ?? []).filter((i) => i.level === "block");
}

/** Reads a stored grounding result, or null if it's missing or from another version. */
export function parseGrounding(raw: unknown): Grounding | null {
  if (!raw || typeof raw !== "object") return null;
  const g = raw as Partial<Grounding>;
  if (g.version !== GROUNDING_VERSION || !Array.isArray(g.issues) || typeof g.checkedAt !== "string") return null;
  return { version: g.version, ok: Boolean(g.ok), issues: g.issues as GroundingIssue[], checkedAt: g.checkedAt };
}
