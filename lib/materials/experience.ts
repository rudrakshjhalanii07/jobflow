import { z } from "zod";

// The experience library: the only source of facts about you. Résumés quote
// it, drafts are built from it and checked against it. Nothing in here is
// inferred; every field is what you typed.

export const EXPERIENCE_KINDS = ["role", "project", "education", "certification", "award", "other"] as const;
export type ExperienceKind = (typeof EXPERIENCE_KINDS)[number];
export const EXPERIENCE_KIND_LABELS: Record<ExperienceKind, string> = {
  role: "Work",
  project: "Project",
  education: "Education",
  certification: "Certification",
  award: "Award",
  other: "Other",
};
export const EXPERIENCE_KIND_PLURALS: Record<ExperienceKind, string> = {
  role: "Work",
  project: "Projects",
  education: "Education",
  certification: "Certifications",
  award: "Awards",
  other: "Other",
};

export type ExperienceEntry = {
  id: string;
  kind: string;
  title: string;
  organization: string | null;
  location: string | null;
  start_date: string | null;
  end_date: string | null;
  is_current: boolean;
  summary: string | null;
  highlights: string[];
  technologies: string[];
  url: string | null;
  position: number;
};

const blank = (v: unknown) => (v === undefined || v === null || (typeof v === "string" && v.trim() === "") ? null : v);
const optionalText = (max: number) => z.preprocess(blank, z.string().trim().max(max, `Keep it under ${max} characters`).nullable());

/** "2024-03" (month input) or "2024-03-01" → the first of that month; blank → null. */
const monthInput = z.preprocess(
  blank,
  z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}(-\d{2})?$/, "Enter a month")
    .transform((s) => `${s.slice(0, 7)}-01`)
    .nullable(),
);

/** One highlight per line; bullets and blank lines are dropped. */
export function splitLines(text: string | null | undefined): string[] {
  return (text ?? "")
    .split("\n")
    .map((l) => l.replace(/^\s*(?:[-•*–]\s+|\d+[.)]\s+)/, "").trim())
    .filter(Boolean);
}

/** Comma- or line-separated technologies, as typed, without duplicates. */
export function splitList(text: string | null | undefined): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of (text ?? "").split(/[,\n]/)) {
    const t = raw.trim();
    if (t && !seen.has(t.toLowerCase())) {
      seen.add(t.toLowerCase());
      out.push(t);
    }
  }
  return out;
}

export const experienceEntrySchema = z
  .object({
    id: z.preprocess(blank, z.uuid().nullable()),
    kind: z.enum(EXPERIENCE_KINDS, "Choose a kind"),
    title: z.string().trim().min(1, "Give it a title").max(200, "Keep it under 200 characters"),
    organization: optionalText(200),
    location: optionalText(200),
    startDate: monthInput,
    endDate: monthInput,
    isCurrent: z.preprocess((v) => v === "on" || v === "true" || v === true, z.boolean()),
    summary: optionalText(2000),
    highlights: z
      .preprocess((v) => splitLines(typeof v === "string" ? v : ""), z.array(z.string().max(1000, "Keep each line under 1000 characters")).max(30, "Up to 30 highlights")),
    technologies: z.preprocess((v) => splitList(typeof v === "string" ? v : ""), z.array(z.string().max(60)).max(60, "Up to 60 technologies")),
    url: z.preprocess(blank, z.url("Enter a full link, starting with https://").max(500).nullable()),
  })
  .superRefine((v, ctx) => {
    if (v.isCurrent && v.endDate) ctx.addIssue({ code: "custom", path: ["endDate"], message: "A current entry has no end date" });
    if (v.startDate && v.endDate && v.endDate < v.startDate) ctx.addIssue({ code: "custom", path: ["endDate"], message: "Ends before it starts" });
  });
export type ExperienceEntryInput = z.infer<typeof experienceEntrySchema>;

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export function formatMonth(date: string | null): string | null {
  if (!date) return null;
  const m = /^(\d{4})-(\d{2})/.exec(date);
  return m ? `${MONTHS[Number(m[2]) - 1]} ${m[1]}` : null;
}

/** "Mar 2022 – Present", "2019 – 2021"-style range; null when no dates. */
export function dateRange(e: Pick<ExperienceEntry, "start_date" | "end_date" | "is_current">): string | null {
  const start = formatMonth(e.start_date);
  const end = e.is_current ? "Present" : formatMonth(e.end_date);
  if (start && end) return `${start} – ${end}`;
  return start ?? end;
}

/** Library order: current first, then most recent end/start, then your own order. */
export function sortEntries<T extends Pick<ExperienceEntry, "is_current" | "end_date" | "start_date" | "position" | "title">>(entries: T[]): T[] {
  const key = (e: T) => (e.is_current ? "9999-99" : (e.end_date ?? e.start_date ?? "0000-00"));
  return [...entries].sort((a, b) => key(b).localeCompare(key(a)) || a.position - b.position || a.title.localeCompare(b.title));
}

/** "Software Engineer, Example Co" — how an entry is named in sources and warnings. */
export function entryLabel(e: Pick<ExperienceEntry, "title" | "organization">): string {
  return e.organization ? `${e.title}, ${e.organization}` : e.title;
}
