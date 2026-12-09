import "server-only";
import { z } from "zod";
import { JOB_SOURCES, RELEVANCE, TRIAGE_STATUSES, WORKPLACE_TYPES, type Relevance } from "@/lib/domain";
import type { ServerSupabase } from "@/lib/supabase/server";

export const jobFiltersSchema = z.object({
  q: z.string().trim().max(200).optional().catch(undefined),
  relevance: z.enum(RELEVANCE).optional().catch(undefined),
  status: z.enum([...TRIAGE_STATUSES, "active"]).optional().catch(undefined),
  source: z.enum(JOB_SOURCES).optional().catch(undefined),
  workplace: z.enum(WORKPLACE_TYPES).optional().catch(undefined),
});
export type JobFilters = z.infer<typeof jobFiltersSchema>;

export function parseJobFilters(params: Record<string, string | string[] | undefined>): JobFilters {
  const flat = Object.fromEntries(
    Object.entries(params).map(([k, v]) => [k, Array.isArray(v) ? v[0] : v || undefined]),
  );
  return jobFiltersSchema.parse(flat);
}

const LIST_COLUMNS =
  "id, title, company_name, location, workplace_type, employment_type, experience_min, experience_max, salary_min, salary_max, salary_currency, salary_period, published_at, created_at, source, apply_url, source_url, relevance, relevance_override, triage_status, job_matches(matched_core, matched_secondary, matched_learning, missing, excluded_hits), job_technologies(tech_slug, optional)";

/** Strip characters with meaning in PostgREST filter syntax. */
function searchTerm(q: string) {
  return q.replace(/[%_,.()*\\:"']/g, " ").trim().replace(/\s+/g, " ");
}

export async function listJobs(supabase: ServerSupabase, userId: string, filters: JobFilters, limit = 100) {
  let query = supabase
    .from("jobs")
    .select(LIST_COLUMNS, { count: "exact" })
    .eq("user_id", userId)
    .order("created_at", { ascending: false })
    .limit(limit);

  if (filters.status === "active" || !filters.status) query = query.in("triage_status", ["new", "shortlisted"]);
  else query = query.eq("triage_status", filters.status);

  if (filters.relevance) {
    // The manual override wins over the computed category.
    query = query.or(
      `relevance_override.eq.${filters.relevance},and(relevance_override.is.null,relevance.eq.${filters.relevance})`,
    );
  }
  if (filters.source) query = query.eq("source", filters.source);
  if (filters.workplace) query = query.eq("workplace_type", filters.workplace);
  if (filters.q) {
    const term = searchTerm(filters.q);
    if (term) query = query.or(`title.ilike.*${term}*,company_name.ilike.*${term}*,location.ilike.*${term}*`);
  }

  const { data, error, count } = await query;
  if (error) throw new Error(`Could not load jobs: ${error.message}`);
  return { jobs: data ?? [], count: count ?? 0 };
}

export type JobListItem = Awaited<ReturnType<typeof listJobs>>["jobs"][number];

export async function getJob(supabase: ServerSupabase, userId: string, id: string) {
  if (!z.uuid().safeParse(id).success) return null;
  const { data, error } = await supabase
    .from("jobs")
    .select(
      "*, job_matches(*), job_technologies(tech_slug, mentions, in_title, optional), job_sightings(source, url, seen_at), companies(id, name, website, industry, employee_range, funding_stage, location)",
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

export async function getOverview(supabase: ServerSupabase, userId: string) {
  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).toISOString();
  const weekAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000).toISOString();

  const count = (build: (q: ReturnType<typeof base>) => ReturnType<typeof base>) => build(base()).then((r) => {
    if (r.error) throw new Error(r.error.message);
    return r.count ?? 0;
  });
  const base = () => supabase.from("jobs").select("id", { count: "exact", head: true }).eq("user_id", userId);
  const byRelevance = (r: Relevance) =>
    count((q) => q.or(`relevance_override.eq.${r},and(relevance_override.is.null,relevance.eq.${r})`).neq("triage_status", "ignored"));

  const [total, today, week, highly, relevant, review, shortlisted, applications, recent] = await Promise.all([
    count((q) => q),
    count((q) => q.gte("created_at", startOfToday)),
    count((q) => q.gte("created_at", weekAgo)),
    byRelevance("highly_relevant"),
    byRelevance("relevant"),
    byRelevance("review"),
    count((q) => q.eq("triage_status", "shortlisted")),
    supabase.from("applications").select("id", { count: "exact", head: true }).eq("user_id", userId).then((r) => r.count ?? 0),
    supabase
      .from("jobs")
      .select("id, title, company_name, location, workplace_type, relevance, relevance_override, created_at, source")
      .eq("user_id", userId)
      .neq("triage_status", "ignored")
      .order("created_at", { ascending: false })
      .limit(6)
      .then((r) => r.data ?? []),
  ]);

  return { total, today, week, highly, relevant, review, shortlisted, applications, recent };
}
