import { z } from "zod";
import { FOLLOW_UP_MAX_DAYS } from "@/lib/applications/schema";

export const OUTREACH_KINDS = ["recruiter_email", "founder_email", "application_follow_up", "linkedin_connection", "linkedin_follow_up", "other"] as const;
export type OutreachKind = (typeof OUTREACH_KINDS)[number];

export const OUTREACH_KIND_LABELS: Record<OutreachKind, string> = {
  recruiter_email: "Email to a recruiter",
  founder_email: "Email to a founder or hiring manager",
  application_follow_up: "Follow-up on an application",
  linkedin_connection: "LinkedIn connection note",
  linkedin_follow_up: "LinkedIn message",
  other: "Other email",
};

export type OutreachChannel = "email" | "linkedin";
export const channelOf = (kind: OutreachKind): OutreachChannel => (kind.startsWith("linkedin_") ? "linkedin" : "email");

/** LinkedIn's limit for a connection note. */
export const LINKEDIN_NOTE_MAX = 300;

export const OUTREACH_STATUSES = ["draft", "approved", "sent", "replied", "cancelled"] as const;
export type OutreachStatus = (typeof OUTREACH_STATUSES)[number];
export const OUTREACH_STATUS_LABELS: Record<OutreachStatus, string> = {
  draft: "Draft",
  approved: "Approved",
  sent: "Sent",
  replied: "Replied",
  cancelled: "Cancelled",
};

const email = z.preprocess(
  (v) => (typeof v === "string" ? v.trim().toLowerCase() || undefined : v),
  z.email("Enter an email address").max(320).optional(),
);

export const outreachEditSchema = z
  .object({
    outreachId: z.uuid(),
    kind: z.enum(OUTREACH_KINDS),
    toEmail: email,
    subject: z.preprocess((v) => (typeof v === "string" ? v.trim() || undefined : v), z.string().max(300, "Up to 300 characters").optional()),
    body: z.string().trim().min(1, "Write the message").max(20_000, "Up to 20,000 characters"),
  })
  .superRefine((v, ctx) => {
    if (channelOf(v.kind) === "linkedin" && v.kind === "linkedin_connection" && v.body.length > LINKEDIN_NOTE_MAX)
      ctx.addIssue({ code: "custom", path: ["body"], message: `LinkedIn notes are at most ${LINKEDIN_NOTE_MAX} characters (now ${v.body.length})` });
  });
export type OutreachEditInput = z.infer<typeof outreachEditSchema>;

/** Days after sending an outreach email to follow up. 0 turns it off. */
export const OUTREACH_FOLLOW_UP_DEFAULT_DAYS = 5;
export const outreachDaysSchema = z.coerce.number().int("Whole days only").min(0, "0 or more").max(FOLLOW_UP_MAX_DAYS, `At most ${FOLLOW_UP_MAX_DAYS} days`);

export function outreachFollowUpDays(raw: unknown): number {
  const v = (raw as { afterOutreachDays?: unknown } | null)?.afterOutreachDays;
  const parsed = outreachDaysSchema.safeParse(v ?? OUTREACH_FOLLOW_UP_DEFAULT_DAYS);
  return parsed.success ? parsed.data : OUTREACH_FOLLOW_UP_DEFAULT_DAYS;
}

/** What can happen next to an outreach in each state. Pure, so the UI and the server agree. */
export function outreachActions(o: { status: string; channel: string; to_email: string | null; gmail_thread_id: string | null; draft_requested_at: string | null; gmail_draft_id: string | null }) {
  const email = o.channel === "email";
  return {
    edit: o.status === "draft" || o.status === "approved",
    approve: o.status === "draft",
    requestDraft: email && o.status === "approved" && !o.draft_requested_at && Boolean(o.to_email || o.gmail_thread_id),
    cancelDraftRequest: email && o.status === "approved" && Boolean(o.draft_requested_at) && !o.gmail_draft_id,
    markSent: o.status === "approved",
    markReplied: o.status === "sent",
    cancel: o.status === "draft" || o.status === "approved",
  };
}

// --- contacts ------------------------------------------------------------------------

export const CONTACT_ROLES = [
  "founder",
  "co_founder",
  "cto",
  "head_of_engineering",
  "engineering_manager",
  "technical_recruiter",
  "talent_acquisition",
  "hr",
  "other",
] as const;
export type ContactRole = (typeof CONTACT_ROLES)[number];
export const CONTACT_ROLE_LABELS: Record<ContactRole, string> = {
  founder: "Founder",
  co_founder: "Co-founder",
  cto: "CTO",
  head_of_engineering: "Head of engineering",
  engineering_manager: "Engineering manager",
  technical_recruiter: "Technical recruiter",
  talent_acquisition: "Talent acquisition",
  hr: "HR",
  other: "Other",
};

const optionalText = (max: number) => z.preprocess((v) => (typeof v === "string" ? v.trim() || undefined : v), z.string().max(max, `Up to ${max} characters`).optional());
const linkedinUrl = z.preprocess(
  (v) => (typeof v === "string" ? v.trim() || undefined : v),
  z
    .url("Enter a full link")
    .max(500)
    .refine((u) => /^https:\/\/([a-z]{2,3}\.)?(www\.)?linkedin\.com\//i.test(u), "Use a linkedin.com link")
    .optional(),
);

export const contactSchema = z.object({
  contactId: z.preprocess((v) => v || undefined, z.uuid().optional()),
  name: z.string().trim().min(1, "Enter a name").max(200),
  designation: optionalText(200),
  role: z.preprocess((v) => v || undefined, z.enum(CONTACT_ROLES).optional()),
  companyName: optionalText(200),
  email,
  linkedinUrl,
  notes: optionalText(4000),
  verified: z.preprocess((v) => v === "on" || v === "1" || v === true, z.boolean()),
});
export type ContactInput = z.infer<typeof contactSchema>;

/** A people search the owner opens themselves; JobFlow never fetches LinkedIn. */
export function linkedinSearchUrl(company: string, who = "recruiter"): string {
  return `https://www.linkedin.com/search/results/people/?keywords=${encodeURIComponent(`${company} ${who}`.trim())}`;
}
