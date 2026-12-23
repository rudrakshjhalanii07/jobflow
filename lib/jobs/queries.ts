import { cityOptions, cityOrFilter } from "./cities";
import "server-only";
import { z } from "zod";
import { RELEVANCE, type Relevance } from "@/lib/domain";
import { pageInfo, pageRange, searchTerm } from "@/lib/list-params";
import { techLabel } from "@/lib/matching/dictionary";
import type { ServerSupabase } from "@/lib/supabase/server";
import { DEFAULT_RELEVANCE, discoverGate, MINE, NOT_ABROAD, OPEN_TO_YOU, postedSince, type JobListState } from "./filters";

export { jobFiltersSchema, parseJobFilters, type JobFilters } from "./filters";

// applications has two foreign keys to jobs (job_id and the ownership key
// (job_id, user_id)), so every embed between them names the one to use.
/** PostgREST: the requested range starts past the last row. */
export const RANGE_NOT_SATISFIABLE = "PGRST103";

const LIST_COLUMNS =
  "id, title, company_name, company_id, location, workplace_type, employment_type, experience_min, experience_max, salary_min, salary_max, salary_currency, salary_period, published_at, created_at, source, apply_url, source_url, relevance, relevance_override, effective_relevance, eligibility, eligibility_override, effective_eligibility, eligibility_route, submitted_via, triage_status, closed_at, job_eligibility(reasons), job_matches(matched_core, matched_secondary, matched_learning, missing, excluded_hits), job_technologies(tech_slug, optional), applications!applications_job_id_fkey(id, application_statuses(label, is_closed))";

export type ListOptions = {
  /** Apply Discover's default view (see `discoverGate`). Off for Shortlisted. */
  discover?: boolean;
  /** Has the owner set up eligibility? Until then it is not filtered on. */
  eligibilityConfigured?: boolean;
};

/**
 * One page of jobs for the list and table views. Every filter, the sort and
 * the page are applied in the database, so both views show the same rows.
 */
export async function listJobs(supabase: ServerSupabase, userId: string, state: JobListState, options: ListOptions = {}) {
  const { filters: f, sort, paging } = state;
  const gate = options.discover ? discoverGate(f, options.eligibilityConfigured ?? false) : null;
  const tech = f.tech ?? [];
  // One inner-joined alias per technology: a job must mention all of them.
  const techEmbeds = tech.map((_, i) => `, t${i}:job_technologies!inner(tech_slug)`).join("");

  /** The filtered query; built twice when a page past the end needs its count. */
  const build = (head = false) => {
    const opts = { count: "exact" as const, head };
    const base = supabase.from("jobs").select(LIST_COLUMNS, opts);
    let query = (techEmbeds ? supabase.from("jobs").select(LIST_COLUMNS + techEmbeds, opts) : base) as typeof base;

    query = query.eq("user_id", userId);
    tech.forEach((slug, i) => {
      query = query.eq(`t${i}.tech_slug`, slug);
    });

    if (!f.status || f.status === "active") query = query.in("triage_status", ["new", "shortlisted"]);
    else if (f.status !== "all") query = query.eq("triage_status", f.status);

    // effective_relevance = coalesce(override, computed): the override wins.
    if (f.relevance) query = query.eq("effective_relevance", f.relevance);
    // effective_eligibility = coalesce(override, computed), like relevance.
    if (f.elig === "unchecked") query = query.is("effective_eligibility", null);
    else if (f.elig) query = query.eq("effective_eligibility", f.elig);
    if (f.route) query = query.eq("eligibility_route", f.route);
    if (gate) query = query.or(gate);
    // Postings gone from their board: out of Matches and Review, still in Everything and Shortlisted.
    if (options.discover && f.show !== "all") query = query.is("closed_at", null);
    if (f.source) query = query.eq("source", f.source);
    if (f.workplace) query = query.eq("workplace_type", f.workplace);
    if (f.city) {
      const city = cityOrFilter(f.city);
      if (city) query = query.or(city);
    }
    if (f.employment) query = query.eq("employment_type", f.employment);
    if (f.company) query = query.eq("company_id", f.company);
    if (f.exp !== undefined) {
      // Keep jobs whose range includes your experience; an open end counts.
      query = query.or(`experience_min.is.null,experience_min.lte.${f.exp}`).or(`experience_max.is.null,experience_max.gte.${f.exp}`);
    }
    if (f.salary !== undefined) {
      // The top of the posted range must reach your minimum. Jobs without pay are left out.
      query = query.or(`salary_max.gte.${f.salary},and(salary_max.is.null,salary_min.gte.${f.salary})`);
      if (f.currency) query = query.eq("salary_currency", f.currency);
    }
    if (f.posted) {
      const since = postedSince(f.posted);
      query = query.or(`published_at.gte.${since},and(published_at.is.null,created_at.gte.${since})`);
    }
    if (f.q) {
      const term = searchTerm(f.q);
      if (term) query = query.or(`title.ilike.*${term}*,company_name.ilike.*${term}*,location.ilike.*${term}*`);
    }
    return query;
  };

  let query = build();
  switch (sort) {
    case "posted":
      query = query.order("published_at", { ascending: false, nullsFirst: false }).order("created_at", { ascending: false });
      break;
    case "relevance":
      query = query.order("relevance_rank", { ascending: false, nullsFirst: false }).order("created_at", { ascending: false });
      break;
    case "salary":
      query = query
        .order("salary_max", { ascending: false, nullsFirst: false })
        .order("salary_min", { ascending: false, nullsFirst: false });
      break;
    case "company":
      query = query.order("company_name", { ascending: true }).order("created_at", { ascending: false });
      break;
    case "title":
      query = query.order("title", { ascending: true });
      break;
    default:
      query = query.order("created_at", { ascending: false });
  }
  // Stable tie-break, so rows never repeat or vanish between pages.
  query = query.order("id", { ascending: true });

  const [from, to] = pageRange(paging);
  const { data, error, count } = await query.range(from, to);
  if (error?.code === RANGE_NOT_SATISFIABLE) {
    // A page past the end (the list shrank): report the real total so the UI can offer the last page.
    const head = await build(true);
    if (head.error) throw new Error(`Could not count jobs: ${head.error.message}`);
    return { jobs: [], page: pageInfo(paging, head.count ?? 0, 0) };
  }
  if (error) throw new Error(`Could not load jobs: ${error.message}`);
  const jobs = data ?? [];
  return { jobs, page: pageInfo(paging, count ?? 0, jobs.length) };
}

export type JobListItem = Awaited<ReturnType<typeof listJobs>>["jobs"][number];

/** Options for the company and technology filters, from the user's own jobs. */
export async function jobFilterOptions(supabase: ServerSupabase, userId: string) {
  const [companies, techs, locations] = await Promise.all([
    supabase.from("companies").select("id, name").eq("user_id", userId).order("name").limit(1000),
    supabase.from("job_technologies").select("tech_slug").eq("user_id", userId).limit(5000),
    supabase.from("jobs").select("location").eq("user_id", userId).not("location", "is", null).limit(5000),
  ]);
  if (companies.error) throw new Error(`Could not load companies: ${companies.error.message}`);
  if (techs.error) throw new Error(`Could not load technologies: ${techs.error.message}`);
  if (locations.error) throw new Error(`Could not load locations: ${locations.error.message}`);
  const slugs = [...new Set((techs.data ?? []).map((t) => t.tech_slug))];
  return {
    companies: companies.data ?? [],
    technologies: slugs.map((slug) => ({ slug, label: techLabel(slug) })).sort((a, b) => a.label.localeCompare(b.label)),
    cities: cityOptions((locations.data ?? []).map((l) => l.location)),
  };
}

export async function getJob(supabase: ServerSupabase, userId: string, id: string) {
  if (!z.uuid().safeParse(id).success) return null;
  const { data, error } = await supabase
    .from("jobs")
    .select(
      "*, job_matches(*), job_eligibility(verdict, route, reasons, rule_version, computed_at), job_technologies(tech_slug, mentions, in_title, optional), job_sightings(source, url, seen_at), companies(id, name, website, industry, employee_range, funding_stage, location), applications!applications_job_id_fkey(id, applied_at, created_at, application_statuses(label, is_closed))",
    )
    .eq("user_id", userId)
    .eq("id", id)
    .maybeSingle();
  if (error) throw new Error(`Could not load job: ${error.message}`);
  return data;
}

export type JobDetail = NonNullable<Awaited<ReturnType<typeof getJob>>>;

export function effectiveRelevance(job: { relevance: string | null; relevance_override: string | null }): Relevance | null {
  const r = job.relevance_override ?? job.relevance;
  return (RELEVANCE as readonly string[]).includes(r ?? "") ? (r as Relevance) : null;
}

/** PostgREST returns a to-one embed as an object, or as an array in some shapes. */
export function firstOf<T>(v: T | T[] | null | undefined): T | null {
  return Array.isArray(v) ? (v[0] ?? null) : (v ?? null);
}

export async function getOverview(supabase: ServerSupabase, userId: string, eligibilityConfigured: boolean) {
  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).toISOString();
  const weekAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000).toISOString();

  const count = (build: (q: ReturnType<typeof base>) => ReturnType<typeof base>) => build(base()).then((r) => {
    if (r.error) throw new Error(r.error.message);
    return r.count ?? 0;
  });
  const base = () => supabase.from("jobs").select("id", { count: "exact", head: true }).eq("user_id", userId);
  // Same rule as Discover: open to you (or not checked), or submitted by you.
  const openToYou = <Q extends { or: (f: string) => Q }>(q: Q) =>
    eligibilityConfigured ? q.or(`${MINE},and(or(${OPEN_TO_YOU}),or(${NOT_ABROAD}))`) : q;
  const byRelevance = (r: Relevance) =>
    count((q) => openToYou(q.eq("effective_relevance", r).neq("triage_status", "ignored").is("closed_at", null)));
  const byEligibility = (e: "unclear" | "not_eligible") =>
    eligibilityConfigured
      ? count((q) => q.eq("effective_eligibility", e).neq("triage_status", "ignored").is("closed_at", null).or(`${MINE},${DEFAULT_RELEVANCE}`))
      : Promise.resolve(0);
  const defaultGate = discoverGate({}, eligibilityConfigured);
  const apps = () => supabase.from("applications").select("id, application_statuses!inner(is_closed)", { count: "exact", head: true }).eq("user_id", userId);
  const appCount = (q: ReturnType<typeof apps>) =>
    q.then((r) => {
      if (r.error) throw new Error(r.error.message);
      return r.count ?? 0;
    });

  const [total, today, week, highly, relevant, review, unclear, notOpen, shortlisted, applications, openApplications, recent] = await Promise.all([
    count((q) => q),
    count((q) => q.gte("created_at", startOfToday)),
    count((q) => q.gte("created_at", weekAgo)),
    byRelevance("highly_relevant"),
    byRelevance("relevant"),
    byRelevance("review"),
    byEligibility("unclear"),
    byEligibility("not_eligible"),
    count((q) => q.eq("triage_status", "shortlisted")),
    appCount(apps()),
    appCount(apps().eq("application_statuses.is_closed", false)),
    (() => {
      let q = supabase
        .from("jobs")
        .select("id, title, company_name, location, workplace_type, relevance, relevance_override, effective_eligibility, created_at, source")
        .eq("user_id", userId)
        .neq("triage_status", "ignored")
        .is("closed_at", null);
      if (defaultGate) q = q.or(defaultGate);
      return q.order("created_at", { ascending: false }).limit(6).then((r) => r.data ?? []);
    })(),
  ]);

  return { total, today, week, highly, relevant, review, unclear, notOpen, shortlisted, applications, openApplications, recent };
}
