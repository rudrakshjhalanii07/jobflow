// Companies: list state, the order of the directory and the edit form.
// Pure and unit-tested.

import { z } from "zod";
import { one, type SearchParams } from "@/lib/list-params";

/** active = something of yours is attached (an application, a contact or outreach); all = every company a job came from. */
export const COMPANY_SHOWS = ["active", "all"] as const;
export type CompanyShow = (typeof COMPANY_SHOWS)[number];

export type CompanyListState = { q?: string; show: CompanyShow };

export function parseCompanyListState(params: SearchParams): CompanyListState {
  const q = one(params, "q")?.trim().slice(0, 100) || undefined;
  const show = one(params, "show");
  return { q, show: (COMPANY_SHOWS as readonly string[]).includes(show ?? "") ? (show as CompanyShow) : "active" };
}

export type CompanyCounts = {
  openJobs: number;
  jobs: number;
  /** Applications where this company is the employer. */
  applications: number;
  /** Applications where this company is the recruiting agency. Kept apart: an agency is never the employer. */
  asAgency: number;
  contacts: number;
  outreach: number;
};

export type CompanyListRow = { id: string; name: string; updated_at: string; counts: CompanyCounts };

/** Something you did is attached to it, beyond jobs being collected from it. */
export function hasActivity(c: CompanyCounts): boolean {
  return c.applications + c.asAgency + c.contacts + c.outreach > 0;
}

/**
 * The directory: filtered by name, then companies with your activity first
 * (most applications, then contacts), then by open jobs, then A–Z.
 */
export function companyDirectory<T extends CompanyListRow>(rows: T[], state: CompanyListState): T[] {
  const q = state.q?.toLowerCase();
  return rows
    .filter((r) => (state.show === "all" ? true : hasActivity(r.counts)))
    .filter((r) => !q || r.name.toLowerCase().includes(q))
    .sort(
      (a, b) =>
        Number(hasActivity(b.counts)) - Number(hasActivity(a.counts)) ||
        b.counts.applications + b.counts.asAgency - (a.counts.applications + a.counts.asAgency) ||
        b.counts.contacts - a.counts.contacts ||
        b.counts.openJobs - a.counts.openJobs ||
        a.name.localeCompare(b.name),
    );
}

/** The count PostgREST returns for an embedded `rel(count)`. */
export function embeddedCount(v: unknown): number {
  const first = Array.isArray(v) ? v[0] : v;
  const n = (first as { count?: unknown } | null | undefined)?.count;
  return typeof n === "number" ? n : 0;
}

const blank = (v: unknown) => (v === undefined || (typeof v === "string" && v.trim() === "") ? null : v);
const optionalText = (max: number) => z.preprocess(blank, z.string().trim().max(max, `Keep it under ${max} characters`).nullable());

export const companyDetailsSchema = z.object({
  companyId: z.uuid(),
  website: z.preprocess(
    blank,
    z
      .url("Enter a full link, starting with https://")
      .max(500)
      .refine((u) => /^https?:\/\//i.test(u), "Enter a full link, starting with https://")
      .nullable(),
  ),
  industry: optionalText(200),
  employeeRange: optionalText(100),
  fundingStage: optionalText(100),
  location: optionalText(200),
  notes: optionalText(20_000),
});
export type CompanyDetailsInput = z.infer<typeof companyDetailsSchema>;

/** The host of a website, without "www.", for matching email senders. */
export function domainOf(website: string | null): string | null {
  if (!website) return null;
  try {
    return new URL(website).hostname.toLowerCase().replace(/^www\./, "") || null;
  } catch {
    return null;
  }
}
