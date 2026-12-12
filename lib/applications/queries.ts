import "server-only";
import { z } from "zod";
import { pageInfo, pageRange, searchTerm } from "@/lib/list-params";
import { RANGE_NOT_SATISFIABLE } from "@/lib/jobs/queries";
import type { ServerSupabase } from "@/lib/supabase/server";
import { followUpBucket, sortStatuses, type ApplicationListState, type FollowUpBucket } from "./schema";

export async function listStatuses(supabase: ServerSupabase, userId: string) {
  const { data, error } = await supabase
    .from("application_statuses")
    .select("id, label, position, is_closed, system_key")
    .eq("user_id", userId)
    .order("position")
    .order("label");
  if (error) throw new Error(`Could not load statuses: ${error.message}`);
  return sortStatuses(data ?? []);
}

export type ApplicationStatusRow = Awaited<ReturnType<typeof listStatuses>>[number];

/** How many applications use each status (to explain why a status cannot be deleted). */
export async function statusUsage(supabase: ServerSupabase, userId: string): Promise<Record<string, number>> {
  const { data, error } = await supabase.from("applications").select("status_id").eq("user_id", userId).limit(10_000);
  if (error) throw new Error(`Could not count applications: ${error.message}`);
  const usage: Record<string, number> = {};
  for (const row of data ?? []) usage[row.status_id] = (usage[row.status_id] ?? 0) + 1;
  return usage;
}

// applications has two foreign keys to jobs; embeds name applications_job_id_fkey.
const LIST_COLUMNS =
  "id, status_id, applied_at, resume_version, salary_expectation, next_interview_at, next_follow_up_at, status_changed_at, created_at, updated_at, status:application_statuses!inner(id, label, position, is_closed, system_key), job:jobs!applications_job_id_fkey!inner(id, title, company_name, location, workplace_type, effective_relevance)";

/**
 * One page of applications. The Kanban board and the table both render this
 * result, so they always agree on filters, order and paging.
 */
export async function listApplications(supabase: ServerSupabase, userId: string, state: ApplicationListState, now = new Date()) {
  const { filters: f, sort, paging } = state;
  const build = (head = false) => {
    let query = supabase.from("applications").select(LIST_COLUMNS, { count: "exact", head }).eq("user_id", userId);
    if (f.status) query = query.eq("status_id", f.status);
    if (f.stage === "open") query = query.eq("status.is_closed", false);
    if (f.stage === "closed") query = query.eq("status.is_closed", true);
    if (f.due) {
      const endOfToday = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 23, 59, 59, 999));
      query = query.lte("next_follow_up_at", endOfToday.toISOString());
    }
    if (f.q) {
      const term = searchTerm(f.q);
      if (term) query = query.or(`title.ilike.*${term}*,company_name.ilike.*${term}*`, { referencedTable: "job" });
    }
    return query;
  };

  let query = build();
  switch (sort) {
    case "created":
      query = query.order("created_at", { ascending: false });
      break;
    case "applied":
      query = query.order("applied_at", { ascending: false, nullsFirst: false });
      break;
    case "company":
      // Orders the applications by a column of their (to-one) job.
      query = query.order("job(company_name)", { ascending: true });
      break;
    case "status":
      query = query.order("status(position)", { ascending: true }).order("updated_at", { ascending: false });
      break;
    case "follow_up":
      query = query.order("next_follow_up_at", { ascending: true, nullsFirst: false });
      break;
    case "interview":
      query = query.order("next_interview_at", { ascending: true, nullsFirst: false });
      break;
    default:
      query = query.order("updated_at", { ascending: false });
  }
  query = query.order("id", { ascending: true });

  const [from, to] = pageRange(paging);
  const { data, error, count } = await query.range(from, to);
  if (error?.code === RANGE_NOT_SATISFIABLE) {
    const head = await build(true);
    if (head.error) throw new Error(`Could not count applications: ${head.error.message}`);
    return { applications: [], page: pageInfo(paging, head.count ?? 0, 0) };
  }
  if (error) throw new Error(`Could not load applications: ${error.message}`);
  const applications = data ?? [];
  return { applications, page: pageInfo(paging, count ?? 0, applications.length) };
}

export type ApplicationListItem = Awaited<ReturnType<typeof listApplications>>["applications"][number];

export async function getApplication(supabase: ServerSupabase, userId: string, id: string) {
  if (!z.uuid().safeParse(id).success) return null;
  const { data, error } = await supabase
    .from("applications")
    .select(
      "*, status:application_statuses(id, label, is_closed, system_key), job:jobs!applications_job_id_fkey(id, title, company_name, company_id, location, workplace_type, employment_type, source, apply_url, source_url, effective_relevance, relevance, relevance_override), employer:companies!applications_company_id_fkey(id, name), agency:companies!applications_agency_owner_fk(id, name), recruiter:contacts!applications_recruiter_owner_fk(id, name, email, linkedin_url)",
    )
    .eq("user_id", userId)
    .eq("id", id)
    .maybeSingle();
  if (error) throw new Error(`Could not load application: ${error.message}`);
  if (!data) return null;

  const [dates, history] = await Promise.all([
    supabase
      .from("follow_up_reminders")
      .select("id, kind, title, due_at, status, note, completed_at")
      .eq("user_id", userId)
      .eq("application_id", id)
      .in("kind", ["interview", "application_follow_up"])
      .order("due_at", { ascending: true }),
    supabase
      .from("activity_log")
      .select("id, action, details, created_at")
      .eq("user_id", userId)
      .eq("application_id", id)
      .order("created_at", { ascending: false })
      .limit(200),
  ]);
  if (dates.error) throw new Error(`Could not load dates: ${dates.error.message}`);
  if (history.error) throw new Error(`Could not load history: ${history.error.message}`);
  return { ...data, dates: dates.data ?? [], history: history.data ?? [] };
}

export type ApplicationDetail = NonNullable<Awaited<ReturnType<typeof getApplication>>>;

// --- follow-ups across applications -------------------------------------------------

const FOLLOW_UP_COLUMNS =
  "id, kind, title, due_at, status, note, application:applications!follow_up_reminders_application_owner_fk(id, status:application_statuses!inner(label, is_closed), job:jobs!applications_job_id_fkey!inner(id, title, company_name)), outreach:outreach!follow_up_reminders_outreach_id_fkey(id, subject, contact:contacts!outreach_contact_id_fkey(name))";

export type FollowUpKindFilter = "interview" | "application_follow_up" | "outreach_follow_up";

/**
 * Pending interviews and follow-ups for every application, sorted by due date
 * and grouped by calendar day in the user's time zone. Done and dismissed
 * ones are history and stay on the application page.
 */
export async function listFollowUps(
  supabase: ServerSupabase,
  userId: string,
  { now = new Date(), timeZone, kind, limit = 500 }: { now?: Date; timeZone?: string | null; kind?: FollowUpKindFilter; limit?: number } = {},
) {
  const query = supabase
    .from("follow_up_reminders")
    .select(FOLLOW_UP_COLUMNS)
    .eq("user_id", userId)
    .in("status", ["pending", "notified"])
    .in("kind", kind ? [kind] : ["interview", "application_follow_up", "outreach_follow_up"])
    .order("due_at", { ascending: true })
    .order("id", { ascending: true })
    .limit(limit);
  const { data, error } = await query;
  if (error) throw new Error(`Could not load follow-ups: ${error.message}`);
  const items = (data ?? []).map((r) => ({ ...r, bucket: followUpBucket(r.due_at, now, timeZone) }));
  const groups: Record<FollowUpBucket, typeof items> = { overdue: [], today: [], upcoming: [] };
  for (const item of items) groups[item.bucket].push(item);
  return { items, groups };
}

export type FollowUpItem = Awaited<ReturnType<typeof listFollowUps>>["items"][number];
