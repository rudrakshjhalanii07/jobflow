import { z } from "zod";
import { TECHNOLOGIES } from "@/lib/matching/dictionary";
import { checkQuotes, checkText, entryText, mergeGrounding, resolveTechnology, technologiesOf, type Corpus, type Grounding, type ProfileFacts } from "./grounding";
import { EXPERIENCE_KINDS, sortEntries, type ExperienceEntry } from "./experience";

/** Library order for a résumé: grouped by kind (work, projects, education…), newest first within each. */
export function resumeOrder(entries: ExperienceEntry[]): ExperienceEntry[] {
  const rank = (k: string) => {
    const i = (EXPERIENCE_KINDS as readonly string[]).indexOf(k);
    return i < 0 ? EXPERIENCE_KINDS.length : i;
  };
  const sorted = sortEntries(entries);
  return sorted.map((e, i) => ({ e, i })).sort((a, b) => rank(a.e.kind) - rank(b.e.kind) || a.i - b.i).map((x) => x.e);
}

// A résumé is a selection from the experience library: which entries, which
// of their highlights (quoted word for word), a headline, a summary and a
// technology line. Titles, organisations and dates are always read live from
// the library, so they can't drift. A tailored résumé is a base résumé
// reordered toward one job; tailoring never adds text.

export const resumeContentSchema = z.object({
  headline: z.string().trim().max(200).nullable().default(null),
  summary: z.string().trim().max(2000).nullable().default(null),
  entries: z
    .array(z.object({ entryId: z.uuid(), highlights: z.array(z.string().max(1000)).max(30).default([]) }))
    .max(100)
    .default([]),
  technologies: z.array(z.string().trim().min(1).max(60)).max(80).default([]),
});
export type ResumeContent = z.infer<typeof resumeContentSchema>;

export function parseResumeContent(raw: unknown): ResumeContent {
  const r = resumeContentSchema.safeParse(raw ?? {});
  return r.success ? r.data : resumeContentSchema.parse({});
}

/** A new base résumé: every entry with every highlight, grouped by kind. */
export function defaultContent(entries: ExperienceEntry[], profile: ProfileFacts | null): ResumeContent {
  const sorted = resumeOrder(entries);
  const technologies: string[] = [];
  const seen = new Set<string>();
  for (const e of sorted)
    for (const t of e.technologies)
      if (!seen.has(t.toLowerCase())) {
        seen.add(t.toLowerCase());
        technologies.push(t);
      }
  return {
    headline: profile?.headline?.trim() || null,
    summary: profile?.summary?.trim() || null,
    entries: sorted.map((e) => ({ entryId: e.id, highlights: [...e.highlights] })),
    technologies: technologies.slice(0, 80),
  };
}

export type TailorResult = { content: ResumeContent; notes: string[]; gaps: string[] };

/**
 * Reorders a résumé toward a job's technologies. Work stays chronological;
 * projects and other entries go most relevant first; within each entry the
 * highlights that mention the job's stack come first; matching technologies
 * lead the technology line. Nothing is added or reworded. `gaps` lists what
 * the job asks for that your library doesn't mention (to know, not to add).
 */
export function tailorContent(base: ResumeContent, entries: ExperienceEntry[], jobTechs: string[]): TailorResult {
  const want = new Set(jobTechs);
  const byId = new Map(entries.map((e) => [e.id, e]));
  const kindOf = (id: string) => byId.get(id)?.kind ?? "other";
  const score = (text: string, listed: string[] = []) => [...technologiesOf(text, listed)].filter((s) => want.has(s)).length;
  const notes: string[] = [];

  const items = base.entries.map((sel, i) => {
    const entry = byId.get(sel.entryId);
    const scored = sel.highlights.map((h, j) => ({ h, j, s: score(h) }));
    const ordered = [...scored].sort((a, b) => b.s - a.s || a.j - b.j).map((x) => x.h);
    const moved = ordered.some((h, j) => h !== sel.highlights[j]);
    if (moved && entry) notes.push(`Moved the highlights of “${entry.title}” that mention this job's stack to the top`);
    return { sel: { entryId: sel.entryId, highlights: ordered }, i, s: entry ? score(entryText(entry), entry.technologies) : 0 };
  });
  // Work keeps its place and order; other entries are ranked within the slots they held.
  const slots = items.map((x) => kindOf(x.sel.entryId) === "role");
  const others = items.filter((x) => kindOf(x.sel.entryId) !== "role").sort((a, b) => b.s - a.s || a.i - b.i);
  const roles = items.filter((x) => kindOf(x.sel.entryId) === "role");
  const reordered = slots.map((isRole) => (isRole ? roles.shift()! : others.shift()!)).map((x) => x.sel);
  if (reordered.some((r, i) => r.entryId !== base.entries[i].entryId)) notes.push("Put the projects that use this job's stack first");

  const techScore = (t: string) => resolveTechnology(t).filter((s) => want.has(s)).length;
  const technologies = base.technologies.map((t, i) => ({ t, i, s: techScore(t) })).sort((a, b) => b.s - a.s || a.i - b.i).map((x) => x.t);
  if (technologies.some((t, i) => t !== base.technologies[i])) notes.push("Led the technology line with the ones this job asks for");

  const have = technologiesOf(entries.map(entryText).join("\n"), entries.flatMap((e) => e.technologies));
  const gaps = jobTechs.filter((s) => !have.has(s)).map((s) => TECHNOLOGIES.find((t) => t.slug === s)?.label ?? s);
  return { content: { ...base, entries: reordered, technologies }, notes: [...new Set(notes)], gaps };
}

/** Grounding for a résumé: quotes still in the library, and nothing unsupported in the free text. */
export function checkResume(content: ResumeContent, entries: ExperienceEntry[], corpus: Corpus, now = new Date()): Grounding {
  const free = [content.headline, content.summary, content.technologies.join(", ")].filter(Boolean).join("\n");
  return mergeGrounding(checkText(free, corpus, now), checkQuotes(content.entries, entries));
}

/** Entries of a résumé, resolved against the library, in résumé order. Deleted ones are skipped. */
export function resolveEntries(content: ResumeContent, entries: ExperienceEntry[]) {
  const byId = new Map(entries.map((e) => [e.id, e]));
  return content.entries.flatMap((s) => {
    const entry = byId.get(s.entryId);
    return entry ? [{ entry, highlights: s.highlights }] : [];
  });
}
