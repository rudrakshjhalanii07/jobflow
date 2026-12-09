// Shared vocabulary. These lists mirror the CHECK constraints in
// supabase/migrations; change both together.

export const JOB_SOURCES = [
  "manual",
  "manual_url",
  "linkedin_email",
  "linkedin_url",
  "greenhouse",
  "lever",
  "ashby",
  "remotive",
  "arbeitnow",
  "career_page",
  "other",
] as const;
export type JobSource = (typeof JOB_SOURCES)[number];

export const SOURCE_LABELS: Record<JobSource, string> = {
  manual: "Manual entry",
  manual_url: "Manual URL",
  linkedin_email: "LinkedIn alert",
  linkedin_url: "LinkedIn link",
  greenhouse: "Greenhouse",
  lever: "Lever",
  ashby: "Ashby",
  remotive: "Remotive",
  arbeitnow: "Arbeitnow",
  career_page: "Career page",
  other: "Other",
};

export const WORKPLACE_TYPES = ["remote", "hybrid", "onsite"] as const;
export type WorkplaceType = (typeof WORKPLACE_TYPES)[number];
export const WORKPLACE_LABELS: Record<WorkplaceType, string> = {
  remote: "Remote",
  hybrid: "Hybrid",
  onsite: "On-site",
};

export const EMPLOYMENT_TYPES = [
  "full_time",
  "part_time",
  "contract",
  "freelance",
  "internship",
  "temporary",
] as const;
export type EmploymentType = (typeof EMPLOYMENT_TYPES)[number];
export const EMPLOYMENT_LABELS: Record<EmploymentType, string> = {
  full_time: "Full-time",
  part_time: "Part-time",
  contract: "Contract",
  freelance: "Freelance",
  internship: "Internship",
  temporary: "Temporary",
};

export const SALARY_PERIODS = ["year", "month", "hour", "project"] as const;
export type SalaryPeriod = (typeof SALARY_PERIODS)[number];

export const RELEVANCE = ["highly_relevant", "relevant", "review", "irrelevant"] as const;
export type Relevance = (typeof RELEVANCE)[number];
export const RELEVANCE_LABELS: Record<Relevance, string> = {
  highly_relevant: "Highly relevant",
  relevant: "Relevant",
  review: "Review",
  irrelevant: "Irrelevant",
};

export const TRIAGE_STATUSES = ["new", "shortlisted", "archived", "ignored"] as const;
export type TriageStatus = (typeof TRIAGE_STATUSES)[number];
export const TRIAGE_LABELS: Record<TriageStatus, string> = {
  new: "New",
  shortlisted: "Shortlisted",
  archived: "Archived",
  ignored: "Ignored",
};

export const APPLICATION_STATUSES = [
  "discovered",
  "shortlisted",
  "preparing",
  "applied",
  "outreach_sent",
  "interview",
  "offer",
  "rejected",
  "withdrawn",
  "archived",
] as const;
export type ApplicationStatus = (typeof APPLICATION_STATUSES)[number];
export const APPLICATION_STATUS_LABELS: Record<ApplicationStatus, string> = {
  discovered: "Discovered",
  shortlisted: "Shortlisted",
  preparing: "Preparing",
  applied: "Applied",
  outreach_sent: "Outreach sent",
  interview: "Interview",
  offer: "Offer",
  rejected: "Rejected",
  withdrawn: "Withdrawn",
  archived: "Archived",
};

export const TECH_CATEGORIES = ["core", "secondary", "learning", "excluded"] as const;
export type TechCategory = (typeof TECH_CATEGORIES)[number];
export const TECH_CATEGORY_LABELS: Record<TechCategory, string> = {
  core: "Core",
  secondary: "Secondary",
  learning: "Learning",
  excluded: "Excluded",
};

export function isOneOf<T extends string>(list: readonly T[], value: unknown): value is T {
  return typeof value === "string" && (list as readonly string[]).includes(value);
}
