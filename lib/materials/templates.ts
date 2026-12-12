import { TECHNOLOGIES } from "@/lib/matching/dictionary";
import { detectTechnologies } from "@/lib/matching/extract";
import { countryName } from "@/lib/eligibility/geo";
import { entryText, technologiesOf, type ProfileFacts } from "./grounding";
import { sortEntries, type ExperienceEntry } from "./experience";

// Template drafting. Fixed wording joins facts quoted from your experience
// library and profile; anything the templates can't know (why this company,
// your notice period…) is left as a [[placeholder]] that blocks approval
// until you write it. No model, no network: the same input gives the same
// draft. AI drafting is Phase 5B and needs its own approval.

export type DraftJob = {
  title: string;
  companyName: string | null;
  employerName: string | null; // the real employer, when known
  employerDisclosed: boolean;
  agencyName: string | null;
  technologies: string[]; // slugs the posting asks for
};
export type DraftInput = { entries: ExperienceEntry[]; profile: ProfileFacts | null; job: DraftJob | null };
export type Draft = { body: string; notes: string[] };

const label = (slug: string) => TECHNOLOGIES.find((t) => t.slug === slug)?.label ?? slug;
const techsIn = (text: string) => detectTechnologies({ title: "", description: text }, TECHNOLOGIES).map((t) => t.slug);

export function listProse(items: string[]): string {
  if (items.length <= 1) return items.join("");
  return `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;
}

/** Entries by how much of the job's stack they mention; ties keep library order. */
export function rankEntries(entries: ExperienceEntry[], jobTechs: string[]) {
  const want = new Set(jobTechs);
  return sortEntries(entries)
    .map((entry, i) => {
      const matched = [...technologiesOf(entryText(entry), entry.technologies)].filter((s) => want.has(s));
      return { entry, matched, i };
    })
    .sort((a, b) => b.matched.length - a.matched.length || a.i - b.i);
}

/** The employer as you may name it: never a guessed client. */
function employer(job: DraftJob | null): string | null {
  if (!job || !job.employerDisclosed) return null;
  return job.employerName ?? job.companyName;
}

export function coverLetterDraft({ entries, profile, job }: DraftInput): Draft {
  const notes: string[] = [];
  const company = employer(job);
  const jobTechs = job?.technologies ?? [];
  const ranked = rankEntries(entries.filter((e) => e.kind === "role" || e.kind === "project"), jobTechs);
  const lines: string[] = [];

  lines.push(company ? `Dear ${company} hiring team,` : job?.agencyName ? `Dear ${job.agencyName} team,` : "Dear hiring team,");
  lines.push("");
  const role = job?.title ? `the ${job.title} role` : "this role";
  lines.push(company ? `I'm applying for ${role} at ${company}.` : `I'm applying for ${role}.`);
  if (profile?.headline?.trim()) lines.push(`I'm a ${profile.headline.trim().replace(/\.$/, "")}.`);

  // Up to four highlights from the two most relevant entries, quoted.
  const picked: { quote: string; from: string }[] = [];
  for (const { entry } of ranked.slice(0, 2)) {
    const from = entry.organization ? `${entry.title}, ${entry.organization}` : entry.title;
    const hs = [...entry.highlights].map((h, j) => ({ h, j, s: techsIn(h).filter((s) => jobTechs.includes(s)).length })).sort((a, b) => b.s - a.s || a.j - b.j);
    for (const { h } of hs.slice(0, 2)) picked.push({ quote: h, from });
  }
  if (picked.length) {
    lines.push("");
    lines.push("Some of the most relevant work from my experience:");
    for (const p of picked.slice(0, 4)) lines.push(`- ${p.quote.replace(/\.$/, "")} (${p.from})`);
  } else {
    notes.push("Your library has no work or project highlights yet, so the letter has none. Add some under Experience.");
  }

  const have = technologiesOf(entries.map(entryText).join("\n"), entries.flatMap((e) => e.technologies));
  const shared = jobTechs.filter((s) => have.has(s));
  const gaps = jobTechs.filter((s) => !have.has(s));
  if (shared.length) {
    lines.push("");
    lines.push(`The posting asks for ${listProse(shared.slice(0, 6).map(label))}, which I've worked with.`);
  }
  if (gaps.length) notes.push(`The posting also asks for ${listProse(gaps.map(label))}; your library doesn't mention ${gaps.length === 1 ? "it" : "them"}, so the letter doesn't either.`);

  lines.push("");
  lines.push(company ? `[[Write: why ${company} and this role, in your own words]]` : "[[Write: why this role, in your own words]]");
  lines.push("");
  lines.push("Thank you for your time. I'd welcome the chance to talk.");
  lines.push("");
  lines.push("Best regards,");
  lines.push(profile?.full_name?.trim() || "[[Write: your name]]");
  const links = [profile?.linkedin_url, profile?.github_url, profile?.portfolio_url].filter(Boolean) as string[];
  if (links.length) lines.push(links.join(" · "));

  return { body: lines.join("\n"), notes };
}

// --- answers --------------------------------------------------------------------

export type AnswerTemplate = { key: string; question: string; draft: (input: DraftInput) => Draft };

const PERIODS: Record<string, string> = { year: "per year", month: "per month", hour: "per hour", project: "per project" };

export const ANSWER_TEMPLATES: AnswerTemplate[] = [
  {
    key: "years_experience",
    question: "How many years of professional experience do you have?",
    draft: ({ profile }) =>
      profile?.years_experience != null
        ? { body: `${profile.years_experience} years.`, notes: [] }
        : { body: "[[Write: your years of experience]]", notes: ["Add your years of experience in Settings → Profile to fill this in."] },
  },
  {
    key: "location",
    question: "Where are you currently based?",
    draft: ({ profile }) =>
      profile?.location?.trim()
        ? { body: `${profile.location.trim()}.`, notes: [] }
        : { body: "[[Write: where you're based]]", notes: ["Add your location in Settings → Profile to fill this in."] },
  },
  {
    key: "work_authorization",
    question: "Are you authorised to work in this location?",
    draft: ({ profile }) => {
      const countries = (profile?.work_authorized_countries ?? []).map(countryName);
      if (!countries.length) return { body: "[[Write: where you're authorised to work]]", notes: ["Set where you can work in Settings to fill this in."] };
      return { body: `I'm authorised to work in ${listProse(countries)}. [[Write: whether that covers this job's location]]`, notes: [] };
    },
  },
  {
    key: "salary",
    question: "What are your salary expectations?",
    draft: ({ profile }) =>
      profile?.salary_min != null
        ? {
            body: `I'm looking for at least ${profile.salary_currency ? `${profile.salary_currency} ` : ""}${profile.salary_min}${profile.salary_period ? ` ${PERIODS[profile.salary_period] ?? ""}` : ""}, depending on the full package.`.replace(/\s+,/, ","),
            notes: ["From your minimum pay in Settings. Change it here if this job calls for a different figure."],
          }
        : { body: "[[Write: your salary expectation]]", notes: ["Set a minimum pay in Settings to fill this in."] },
  },
  {
    key: "notice_period",
    question: "What is your notice period?",
    draft: () => ({ body: "[[Write: your notice period]]", notes: ["JobFlow doesn't know your notice period. Save your answer to the library to reuse it."] }),
  },
  {
    key: "relevant_project",
    question: "Tell us about a project you're proud of.",
    draft: ({ entries, job }) => {
      const top = rankEntries(entries.filter((e) => e.kind === "project" || e.kind === "role"), job?.technologies ?? [])[0]?.entry;
      if (!top) return { body: "[[Write: a project you're proud of]]", notes: ["Add a project under Experience to fill this in."] };
      const head = top.organization ? `${top.title} (${top.organization})` : top.title;
      const parts = [`${head}${top.summary ? `: ${top.summary.trim()}` : "."}`];
      if (top.highlights.length) parts.push(...top.highlights.slice(0, 3).map((h) => `- ${h}`));
      parts.push("[[Write: why it matters to you]]");
      return { body: parts.join("\n"), notes: [`From “${head}” in your library.`] };
    },
  },
  {
    key: "why_company",
    question: "Why do you want to work here?",
    draft: ({ job }) => {
      const company = employer(job);
      return { body: `[[Write: why ${company ?? "this company"}, in your own words]]`, notes: ["Only you can answer this one; JobFlow won't invent a reason."] };
    },
  },
  {
    key: "links",
    question: "Links to your LinkedIn, GitHub or portfolio",
    draft: ({ profile }) => {
      const links = [
        profile?.linkedin_url && `LinkedIn: ${profile.linkedin_url}`,
        profile?.github_url && `GitHub: ${profile.github_url}`,
        profile?.portfolio_url && `Portfolio: ${profile.portfolio_url}`,
      ].filter(Boolean) as string[];
      return links.length ? { body: links.join("\n"), notes: [] } : { body: "[[Write: your links]]", notes: ["Add your links in Settings → Profile to fill this in."] };
    },
  },
];

export function answerTemplate(key: string): AnswerTemplate | undefined {
  return ANSWER_TEMPLATES.find((t) => t.key === key);
}

export { libraryMatches, questionSimilarity } from "./library";
