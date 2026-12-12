import { TECHNOLOGIES } from "@/lib/matching/dictionary";
import { entryText, technologiesOf, type ProfileFacts } from "@/lib/materials/grounding";
import type { ExperienceEntry } from "@/lib/materials/experience";
import { listProse, rankEntries, type DraftJob } from "@/lib/materials/templates";
import { LINKEDIN_NOTE_MAX, type OutreachKind } from "./schema";

// Outreach drafts, the same way as cover letters: fixed wording, facts quoted
// from the experience library and profile, and [[placeholders]] for what only
// the owner can say. No model, no network. Nothing is sent: the owner approves
// the text, then copies it or asks for a Gmail draft.

export type OutreachContact = { name: string | null; companyName: string | null };
export type OutreachDraftInput = {
  kind: OutreachKind;
  entries: ExperienceEntry[];
  profile: ProfileFacts | null;
  job: DraftJob | null;
  contact: OutreachContact | null;
  /** For follow-ups: the day you applied, as written ("3 December"). */
  appliedOn?: string | null;
};
export type OutreachDraft = { subject: string | null; body: string; notes: string[] };

const label = (slug: string) => TECHNOLOGIES.find((t) => t.slug === slug)?.label ?? slug;
const firstName = (name: string | null | undefined) => name?.trim().split(/\s+/)[0] || null;

/** Who the message may name as the employer: never an undisclosed client. */
function where(job: DraftJob | null, contact: OutreachContact | null): string | null {
  if (job) return job.employerDisclosed ? (job.employerName ?? job.companyName) : null;
  return contact?.companyName ?? null;
}

/** One highlight, quoted, from the entry closest to the job's stack. */
function bestHighlight(entries: ExperienceEntry[], jobTechs: string[]): { quote: string; from: string } | null {
  const ranked = rankEntries(entries.filter((e) => e.kind === "role" || e.kind === "project"), jobTechs);
  for (const { entry } of ranked) {
    const h = entry.highlights[0];
    if (h) return { quote: h.replace(/\.$/, ""), from: entry.organization ? `${entry.title} at ${entry.organization}` : entry.title };
  }
  return null;
}

function sharedStack(entries: ExperienceEntry[], jobTechs: string[]): string[] {
  const have = technologiesOf(entries.map(entryText).join("\n"), entries.flatMap((e) => e.technologies));
  return jobTechs.filter((s) => have.has(s)).slice(0, 4).map(label);
}

function signature(profile: ProfileFacts | null): string[] {
  const links = [profile?.linkedin_url, profile?.github_url, profile?.portfolio_url].filter(Boolean) as string[];
  return [profile?.full_name?.trim() || "[[Write: your name]]", ...(links.length ? [links.join(" · ")] : [])];
}

export function outreachDraft(input: OutreachDraftInput): OutreachDraft {
  const { kind, entries, profile, job, contact } = input;
  const notes: string[] = [];
  const company = where(job, contact);
  const hello = firstName(contact?.name) ? `Hi ${firstName(contact?.name)},` : "Hi,";
  const role = job?.title ? `the ${job.title} role` : "a role on your team";
  const jobTechs = job?.technologies ?? [];
  const highlight = bestHighlight(entries, jobTechs);
  const stack = sharedStack(entries, jobTechs);
  const headline = profile?.headline?.trim().replace(/\.$/, "");
  if (!highlight) notes.push("Your library has no highlights yet, so the message quotes none. Add some under Experience.");
  if (job && !job.employerDisclosed) notes.push("The client isn't disclosed, so the message doesn't name an employer.");

  switch (kind) {
    case "linkedin_connection": {
      // One short paragraph; LinkedIn cuts notes at 300 characters.
      const parts = [
        hello,
        company ? `I'm interested in ${role} at ${company}.` : `I'm interested in ${role}.`,
        headline ? `I'm a ${headline}.` : "",
        "[[Write: one line on why you'd like to connect]]",
        firstName(profile?.full_name) ?? "",
      ].filter(Boolean);
      let body = parts.join(" ");
      if (body.length > LINKEDIN_NOTE_MAX) {
        body = parts.filter((p) => !p.startsWith("I'm a ")).join(" ");
        notes.push("Your headline was left out to stay under LinkedIn's 300 characters.");
      }
      return { subject: null, body, notes };
    }
    case "linkedin_follow_up": {
      const lines = [
        hello,
        "",
        company ? `Thanks for connecting. I recently applied for ${role} at ${company}, and I'd love to learn more about the team.` : `Thanks for connecting. I'd love to learn more about ${role}.`,
        ...(highlight ? ["", `A recent example of my work: ${highlight.quote} (${highlight.from}).`] : []),
        "",
        "[[Write: a specific question or why this team]]",
        "",
        firstName(profile?.full_name) ?? "[[Write: your name]]",
      ];
      return { subject: null, body: lines.join("\n"), notes };
    }
    case "application_follow_up": {
      const lines = [
        hello,
        "",
        `I applied for ${role}${company ? ` at ${company}` : ""}${input.appliedOn ? ` on ${input.appliedOn}` : ""} and wanted to follow up. I'm still very interested.`,
        ...(stack.length ? ["", `The role's focus on ${listProse(stack)} matches what I've been working with.`] : []),
        ...(highlight ? [`For example: ${highlight.quote} (${highlight.from}).`] : []),
        "",
        "Is there anything else I can share to help with your review?",
        "",
        "Best regards,",
        ...signature(profile),
      ];
      return { subject: `Following up: ${job?.title ?? "my application"}${company ? ` at ${company}` : ""}`, body: lines.join("\n"), notes };
    }
    case "recruiter_email":
    case "founder_email": {
      const founder = kind === "founder_email";
      const lines = [
        hello,
        "",
        founder
          ? `I'm writing about ${role}${company ? ` at ${company}` : ""}. [[Write: what draws you to what they're building]]`
          : `I came across ${role}${company ? ` at ${company}` : ""} and I'd like to be considered.`,
        ...(headline ? ["", `I'm a ${headline}.`] : []),
        ...(highlight ? ["", `Some recent work: ${highlight.quote} (${highlight.from}).`] : []),
        ...(stack.length ? [`I've worked with ${listProse(stack)}, which the role asks for.`] : []),
        "",
        founder ? "Would you be open to a short call?" : "Could we find a time to talk, or could you point me to the right person?",
        "",
        "Best regards,",
        ...signature(profile),
      ];
      return {
        subject: `${job?.title ?? "Engineering role"}${company ? ` at ${company}` : ""}${profile?.full_name ? ` – ${profile.full_name.trim()}` : ""}`.slice(0, 300),
        body: lines.join("\n"),
        notes,
      };
    }
    default:
      return { subject: null, body: [hello, "", "[[Write: your message]]", "", "Best regards,", ...signature(profile)].join("\n"), notes };
  }
}
