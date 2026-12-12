import "server-only";
import type { ServerSupabase } from "@/lib/supabase/server";
import { detectAgency, type AgencySignal } from "./agency";
import { findDuplicates, shortlist, type DuplicateCandidate, type DuplicateLevel } from "./duplicates";

// Loads what the pure detectors in agency.ts and duplicates.ts need, for one
// job, from the signed-in user's own rows (RLS applies on top of user_id).

const LIGHT =
  "id, title, company_name, location, workplace_type, source, external_id, canonical_url, apply_url, source_url, closed_at, applications!applications_job_id_fkey(id, applied_at, status:application_statuses(label, is_closed, system_key))";
const PAGE = 1000;
const MAX_JOBS = 10_000;

type LightRow = {
  id: string;
  title: string;
  company_name: string;
  location: string | null;
  workplace_type: string | null;
  source: string;
  external_id: string | null;
  canonical_url: string | null;
  apply_url: string | null;
  source_url: string | null;
  closed_at: string | null;
  applications: ApplicationRef[] | ApplicationRef | null;
};
type ApplicationRef = {
  id: string;
  applied_at: string | null;
  status: { label: string; is_closed: boolean; system_key: string | null } | { label: string; is_closed: boolean; system_key: string | null }[] | null;
};

export type DuplicateApplication = { id: string; status: string; closed: boolean; appliedAt: string | null };

export type DuplicateRow = {
  jobId: string;
  level: DuplicateLevel;
  reasons: string[];
  title: string;
  companyName: string;
  location: string | null;
  source: string;
  closedAt: string | null;
  agency: AgencySignal;
  application: DuplicateApplication | null;
};

export type DuplicateReport = { agency: AgencySignal; duplicates: DuplicateRow[] };

const one = <T,>(v: T | T[] | null | undefined): T | null => (Array.isArray(v) ? (v[0] ?? null) : (v ?? null));

function candidate(row: LightRow, description?: string | null): DuplicateCandidate {
  return {
    id: row.id,
    title: row.title,
    companyName: row.company_name,
    location: row.location,
    workplaceType: row.workplace_type,
    source: row.source,
    externalId: row.external_id,
    canonicalUrl: row.canonical_url,
    applyUrl: row.apply_url,
    sourceUrl: row.source_url,
    description,
  };
}

export type JobIndex = LightRow[];

/** Every job of the user, light columns only: load once, reuse across several reports. */
export async function lightJobs(supabase: ServerSupabase, userId: string): Promise<LightRow[]> {
  const rows: LightRow[] = [];
  for (let from = 0; from < MAX_JOBS; from += PAGE) {
    const { data, error } = await supabase.from("jobs").select(LIGHT).eq("user_id", userId).order("id").range(from, from + PAGE - 1);
    if (error) throw new Error(`Could not load jobs: ${error.message}`);
    rows.push(...((data ?? []) as unknown as LightRow[]));
    if (!data || data.length < PAGE) break;
  }
  return rows;
}

/**
 * Agency reading of one job, plus the other jobs that may be the same
 * opening, each with its own source, agency reading and application.
 * Returns null when the job doesn't exist for this user.
 */
export async function duplicateReport(supabase: ServerSupabase, userId: string, jobId: string, index?: JobIndex): Promise<DuplicateReport | null> {
  const [{ data: target, error }, all] = await Promise.all([
    supabase.from("jobs").select(`${LIGHT}, description`).eq("user_id", userId).eq("id", jobId).maybeSingle(),
    index ?? lightJobs(supabase, userId),
  ]);
  if (error) throw new Error(`Could not load the job: ${error.message}`);
  if (!target) return null;
  const targetRow = target as unknown as LightRow & { description: string | null };
  const targetCandidate = candidate(targetRow, targetRow.description);
  const agency = detectAgency({ title: targetRow.title, description: targetRow.description });

  const ids = shortlist(targetCandidate, all.map((r) => candidate(r)));
  if (ids.length === 0) return { agency, duplicates: [] };

  const { data: texts, error: textError } = await supabase.from("jobs").select("id, description").eq("user_id", userId).in("id", ids);
  if (textError) throw new Error(`Could not load job descriptions: ${textError.message}`);
  const description = new Map((texts ?? []).map((t) => [t.id, t.description]));
  const byId = new Map(all.map((r) => [r.id, r]));
  const others = ids.map((id) => byId.get(id)!).map((r) => candidate(r, description.get(r.id)));

  const duplicates = findDuplicates(targetCandidate, others).map((m): DuplicateRow => {
    const row = byId.get(m.id)!;
    const app = one(row.applications);
    const status = one(app?.status);
    return {
      jobId: row.id,
      level: m.level,
      reasons: m.reasons,
      title: row.title,
      companyName: row.company_name,
      location: row.location,
      source: row.source,
      closedAt: row.closed_at,
      agency: detectAgency({ title: row.title, description: description.get(row.id) }),
      application: app ? { id: app.id, status: status?.label ?? "In your pipeline", closed: Boolean(status?.is_closed), appliedAt: app.applied_at } : null,
    };
  });
  return { agency, duplicates };
}

/** Duplicates that already have an application: what creating one more would repeat. */
export const withApplications = (rows: DuplicateRow[]) => rows.filter((r) => r.application);

/** Duplicates you have already applied to: what moving to Applied would repeat. */
export const alreadyApplied = (rows: DuplicateRow[]) => rows.filter((r) => r.application?.appliedAt);

/** What's kept in activity_log when a warning is passed: enough to see later what was overridden. */
export function warningDetails(rows: DuplicateRow[]) {
  return rows.slice(0, 10).map((r) => ({
    job_id: r.jobId,
    application_id: r.application?.id ?? null,
    level: r.level,
    reasons: r.reasons,
    title: r.title,
    company: r.companyName,
    source: r.source,
  }));
}
