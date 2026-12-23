// Job list URL state: filters, sort, view and paging. Pure, unit-tested, and
// the single source for the list view, the table view and the query.

import { z } from "zod";
import {
  ELIGIBILITY,
  EMPLOYMENT_TYPES,
  JOB_SOURCES,
  RELEVANCE,
  ROUTES,
  TRIAGE_STATUSES,
  WORKPLACE_TYPES,
} from "@/lib/domain";
import { many, one, parsePaging, type Paging, type SearchParams } from "@/lib/list-params";
import { CITY_SLUGS } from "./cities";

export const JOB_SORTS = ["newest", "posted", "relevance", "salary", "company", "title"] as const;
export type JobSort = (typeof JOB_SORTS)[number];
export const JOB_SORT_LABELS: Record<JobSort, string> = {
  newest: "Newest added",
  posted: "Date posted",
  relevance: "Relevance",
  salary: "Salary (highest)",
  company: "Company (A–Z)",
  title: "Title (A–Z)",
};

export const POSTED_WITHIN = ["1", "3", "7", "14", "30"] as const;
export type PostedWithin = (typeof POSTED_WITHIN)[number];
export const POSTED_LABELS: Record<PostedWithin, string> = {
  "1": "Last 24 hours",
  "3": "Last 3 days",
  "7": "Last 7 days",
  "14": "Last 14 days",
  "30": "Last 30 days",
};

export const JOB_VIEWS = ["list", "table"] as const;
export type JobView = (typeof JOB_VIEWS)[number];

export const MAX_TECH_FILTERS = 5;
const slug = z.string().regex(/^[a-z0-9][a-z0-9_.+#-]*$/).max(60);

export const jobFiltersSchema = z.object({
  q: z.string().trim().max(200).optional().catch(undefined),
  relevance: z.enum(RELEVANCE).optional().catch(undefined),
  /** Eligibility verdict (override applied); "unchecked" = not classified. */
  elig: z.enum([...ELIGIBILITY, "unchecked"]).optional().catch(undefined),
  /** How the job would be taken: remote, in your country, abroad. */
  route: z.enum(ROUTES).optional().catch(undefined),
  /** "all" turns off Discover's default view (relevant and open to you). */
  show: z.enum(["all"]).optional().catch(undefined),
  status: z.enum([...TRIAGE_STATUSES, "active", "all"]).optional().catch(undefined),
  source: z.enum(JOB_SOURCES).optional().catch(undefined),
  workplace: z.enum(WORKPLACE_TYPES).optional().catch(undefined),
  /** A city (or metro) the location names: "mumbai" also matches Navi Mumbai and Thane. */
  city: z.enum(CITY_SLUGS).optional().catch(undefined),
  employment: z.enum(EMPLOYMENT_TYPES).optional().catch(undefined),
  /** Your years of experience: keeps jobs whose range includes it (open ends count). */
  exp: z.coerce.number().min(0).max(60).optional().catch(undefined),
  /** Minimum acceptable pay: keeps jobs whose top of range reaches it. */
  salary: z.coerce.number().int().min(0).max(1_000_000_000).optional().catch(undefined),
  currency: z.string().trim().toUpperCase().length(3).optional().catch(undefined),
  /** Every technology listed must be detected in the job. */
  tech: z.array(slug).max(MAX_TECH_FILTERS).optional().catch(undefined),
  posted: z.enum(POSTED_WITHIN).optional().catch(undefined),
  company: z.uuid().optional().catch(undefined),
});
export type JobFilters = z.infer<typeof jobFiltersSchema>;

export type JobListState = {
  filters: JobFilters;
  sort: JobSort;
  view: JobView;
  paging: Paging;
};

export function parseJobListState(params: SearchParams): JobListState {
  const filters = jobFiltersSchema.parse({
    q: one(params, "q"),
    relevance: one(params, "relevance"),
    elig: one(params, "elig"),
    route: one(params, "route"),
    show: one(params, "show"),
    status: one(params, "status"),
    source: one(params, "source"),
    workplace: one(params, "workplace"),
    city: one(params, "city"),
    employment: one(params, "employment"),
    exp: one(params, "exp"),
    salary: one(params, "salary"),
    currency: one(params, "currency"),
    tech: many(params, "tech").slice(0, MAX_TECH_FILTERS),
    posted: one(params, "posted"),
    company: one(params, "company"),
  });
  if (filters.tech?.length === 0) delete filters.tech;
  const sort = one(params, "sort");
  const view = one(params, "view");
  return {
    filters,
    sort: (JOB_SORTS as readonly string[]).includes(sort ?? "") ? (sort as JobSort) : "newest",
    view: (JOB_VIEWS as readonly string[]).includes(view ?? "") ? (view as JobView) : "list",
    paging: parsePaging(params),
  };
}

/** Back-compat for callers that only need filters. */
export function parseJobFilters(params: SearchParams): JobFilters {
  return parseJobListState(params).filters;
}

/** The URL params that reproduce a state (for links that keep it). */
export function jobStateParams(state: JobListState): Record<string, string | string[] | undefined> {
  const f = state.filters;
  return {
    q: f.q,
    relevance: f.relevance,
    elig: f.elig,
    route: f.route,
    show: f.show,
    status: f.status,
    source: f.source,
    workplace: f.workplace,
    city: f.city,
    employment: f.employment,
    exp: f.exp?.toString(),
    salary: f.salary?.toString(),
    currency: f.currency,
    tech: f.tech,
    posted: f.posted,
    company: f.company,
    sort: state.sort === "newest" ? undefined : state.sort,
    view: state.view === "list" ? undefined : state.view,
    per: state.paging.perPage === 25 ? undefined : String(state.paging.perPage),
    page: state.paging.page === 1 ? undefined : String(state.paging.page),
  };
}

/** Which filters the user set (ignoring ones a page forces, like Shortlisted's status, and the view switch). */
export function activeFilterCount(filters: JobFilters, forced: Partial<JobFilters> = {}): number {
  return Object.entries(filters).filter(
    ([k, v]) => k !== "show" && v !== undefined && !(Array.isArray(v) && v.length === 0) && !(k in forced),
  ).length;
}

/** Your own submissions: jobs added through the app's form. */
export const MINE = "submitted_via.eq.app_form";
/** The relevance Discover shows by default. */
export const DEFAULT_RELEVANCE = "effective_relevance.in.(highly_relevant,relevant)";
/** Open to you, or not checked yet (a failed check never hides a job). */
export const OPEN_TO_YOU = "effective_eligibility.is.null,effective_eligibility.in.(eligible,likely)";
/** Abroad's tab also lists jobs whose sponsorship is unknown: only "not open" is left out. */
export const NOT_RULED_OUT = "effective_eligibility.is.null,effective_eligibility.in.(eligible,likely,unclear)";
/** Not a relocation job (or route unknown): what Discover's default view shows. */
export const NOT_ABROAD = "eligibility_route.is.null,eligibility_route.neq.abroad";

/**
 * Discover's default view, as one PostgREST `or` filter (null: no gate).
 *
 * - Automatically found jobs: highly relevant or relevant, open to you
 *   (eligible, likely, or not checked yet) and not abroad. Eligibility only
 *   counts once you have set it up in Settings.
 * - Jobs abroad (relocation) are kept apart in their own tab (`route=abroad`),
 *   which shows every one that isn't ruled out.
 * - Jobs you submitted through the form are always shown: no default
 *   hides them.
 * - A relevance, eligibility or route filter you pick replaces that part of
 *   the default, and `show=all` turns the gate off.
 */
export function discoverGate(f: JobFilters, eligibilityConfigured: boolean): string | null {
  if (f.show === "all") return null;
  const parts: string[] = [];
  if (!f.relevance) parts.push(DEFAULT_RELEVANCE);
  if (eligibilityConfigured && !f.elig) parts.push(`or(${f.route === "abroad" ? NOT_RULED_OUT : OPEN_TO_YOU})`);
  if (eligibilityConfigured && !f.route) parts.push(`or(${NOT_ABROAD})`);
  if (parts.length === 0) return null;
  return parts.length === 1 ? `${MINE},${parts[0]}` : `${MINE},and(${parts.join(",")})`;
}

/** Start of the "posted within" window. A job's date is published_at, else when it was added. */
export function postedSince(posted: PostedWithin, now = new Date()): string {
  return new Date(now.getTime() - Number(posted) * 24 * 60 * 60 * 1000).toISOString();
}
