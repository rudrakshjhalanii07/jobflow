import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database, Json, Tables } from "@/lib/supabase/database.types";
import {
  classifyEligibility,
  ELIGIBILITY,
  ELIGIBILITY_RULE_VERSION,
  isConfigured,
  RELOCATION,
  signalsForStorage,
  type Eligibility,
  type EligibilityProfile,
} from "./classify";
import type { EligibilityJob } from "./extract";

type Db = SupabaseClient<Database>;

type ProfileRow = Pick<
  Tables<"profiles">,
  "residence_country" | "work_authorized_countries" | "needs_sponsorship_elsewhere" | "relocation" | "accepts_contractor" | "home_city"
>;

export const ELIGIBILITY_PROFILE_COLUMNS =
  "residence_country, work_authorized_countries, needs_sponsorship_elsewhere, relocation, accepts_contractor, home_city";

export function toEligibilityProfile(row: ProfileRow | null | undefined): EligibilityProfile {
  return {
    residenceCountry: row?.residence_country ?? null,
    authorizedCountries: row?.work_authorized_countries ?? [],
    needsSponsorshipElsewhere: row?.needs_sponsorship_elsewhere ?? null,
    relocation: (RELOCATION as readonly string[]).includes(row?.relocation ?? "") ? (row!.relocation as EligibilityProfile["relocation"]) : null,
    // Contractor work is accepted unless the owner turned it off.
    acceptsContractor: row?.accepts_contractor ?? true,
    homeCity: row?.home_city ?? null,
  };
}

export async function loadEligibilityProfile(supabase: Db, userId: string): Promise<EligibilityProfile> {
  const { data, error } = await supabase.from("profiles").select(ELIGIBILITY_PROFILE_COLUMNS).eq("id", userId).maybeSingle();
  if (error) throw new Error(`Could not load eligibility settings: ${error.message}`);
  return toEligibilityProfile(data);
}

export type JobForEligibility = EligibilityJob & { id: string };
const JOB_COLUMNS = "id, title, location, workplace_type, description, source, raw";

type Stored = { verdict: string; reasons: string[]; rule_version: number; route?: string | null };

export type StoreOutcome = "created" | "changed" | "unchanged" | "skipped";

function sameResult(prev: Stored | undefined, verdict: Eligibility, route: string | null, reasons: string[]): boolean {
  return (
    prev !== undefined &&
    prev.verdict === verdict &&
    (prev.route ?? null) === route &&
    prev.rule_version === ELIGIBILITY_RULE_VERSION &&
    prev.reasons.length === reasons.length &&
    prev.reasons.every((r, i) => r === reasons[i])
  );
}

/**
 * Classify one job and store the verdict. Idempotent: an identical result is
 * not rewritten, and a rerun never adds rows (one job_eligibility row per
 * job). A changed verdict is recorded in activity_log with the old and new
 * values, so history is kept. The owner's override is never touched, and
 * relevance is never touched.
 */
export async function classifyAndStore(
  supabase: Db,
  userId: string,
  job: JobForEligibility,
  profile: EligibilityProfile,
  previous?: Stored | null,
  options: { dryRun?: boolean } = {},
): Promise<{ outcome: StoreOutcome; verdict: Eligibility | null }> {
  const result = classifyEligibility(job, profile);
  if (!result) return { outcome: "skipped", verdict: null };

  let prev = previous ?? undefined;
  if (previous === undefined) {
    const { data, error } = await supabase.from("job_eligibility").select("verdict, reasons, rule_version, route").eq("job_id", job.id).maybeSingle();
    if (error) throw new Error(`Could not read the stored eligibility: ${error.message}`);
    prev = data ?? undefined;
  }
  if (sameResult(prev, result.verdict, result.route, result.reasons)) return { outcome: "unchanged", verdict: result.verdict };
  const outcome: StoreOutcome = prev ? "changed" : "created";
  if (options.dryRun) return { outcome, verdict: result.verdict };

  const up = await supabase.from("job_eligibility").upsert({
    job_id: job.id,
    user_id: userId,
    verdict: result.verdict,
    route: result.route,
    reasons: result.reasons,
    signals: signalsForStorage(result.signals) as unknown as NonNullable<Json>,
    rule_version: ELIGIBILITY_RULE_VERSION,
    computed_at: new Date().toISOString(),
  });
  if (up.error) throw new Error(`Could not store eligibility: ${up.error.message}`);

  const jobUpdate = await supabase.from("jobs").update({ eligibility: result.verdict, eligibility_route: result.route }).eq("id", job.id).eq("user_id", userId);
  if (jobUpdate.error) throw new Error(`Could not update eligibility: ${jobUpdate.error.message}`);

  if (prev && prev.verdict !== result.verdict) {
    await supabase.from("activity_log").insert({
      user_id: userId,
      entity_type: "job",
      entity_id: job.id,
      job_id: job.id,
      action: "job.eligibility_changed",
      details: { from: prev.verdict, to: result.verdict, route: result.route, rule_version: ELIGIBILITY_RULE_VERSION, previous_rule_version: prev.rule_version },
    });
  }
  return { outcome, verdict: result.verdict };
}

export type ReclassifyReport = {
  configured: boolean;
  processed: number;
  created: number;
  changed: number;
  unchanged: number;
  failed: number;
  verdicts: Record<Eligibility, number>;
};

/**
 * Re-check every job of one user against their eligibility settings. Used by
 * Settings (after a save) and by the backfill script. With `dryRun` nothing
 * is written; the report says what would change.
 */
export async function reclassifyAllJobs(
  supabase: Db,
  userId: string,
  options: { dryRun?: boolean; profile?: EligibilityProfile } = {},
): Promise<ReclassifyReport> {
  const profile = options.profile ?? (await loadEligibilityProfile(supabase, userId));
  const report: ReclassifyReport = {
    configured: isConfigured(profile),
    processed: 0,
    created: 0,
    changed: 0,
    unchanged: 0,
    failed: 0,
    verdicts: Object.fromEntries(ELIGIBILITY.map((e) => [e, 0])) as Record<Eligibility, number>,
  };
  if (!report.configured) return report;

  const PAGE = 200;
  for (let from = 0; ; from += PAGE) {
    const { data: jobs, error } = await supabase
      .from("jobs")
      .select(JOB_COLUMNS)
      .eq("user_id", userId)
      .order("created_at", { ascending: true })
      .order("id", { ascending: true })
      .range(from, from + PAGE - 1);
    if (error) throw new Error(`Could not load jobs: ${error.message}`);
    if (!jobs || jobs.length === 0) break;

    const { data: stored, error: storedError } = await supabase
      .from("job_eligibility")
      .select("job_id, verdict, reasons, rule_version, route")
      .in("job_id", jobs.map((j) => j.id));
    if (storedError) throw new Error(`Could not load stored eligibility: ${storedError.message}`);
    const byJob = new Map((stored ?? []).map((s) => [s.job_id, s]));

    for (const job of jobs) {
      report.processed++;
      try {
        const { outcome, verdict } = await classifyAndStore(supabase, userId, job, profile, byJob.get(job.id) ?? null, options);
        if (verdict) report.verdicts[verdict]++;
        if (outcome === "created") report.created++;
        else if (outcome === "changed") report.changed++;
        else if (outcome === "unchanged") report.unchanged++;
      } catch (e) {
        report.failed++;
        console.error("[eligibility] job", job.id, e instanceof Error ? e.message : e);
      }
    }
    if (jobs.length < PAGE) break;
  }
  return report;
}
