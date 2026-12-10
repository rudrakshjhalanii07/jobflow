import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database, Json, Tables } from "@/lib/supabase/database.types";
import type { SubmittedVia } from "@/lib/domain";
import type { EligibilityProfile } from "@/lib/eligibility/classify";
import { classifyAndStore, loadEligibilityProfile } from "@/lib/eligibility/service";
import { loadMatcher, matchAndStore, type Matcher } from "@/lib/matching/service";
import { domainFromUrl, normalizeCompanyName } from "./normalize";
import { normalizedJobSchema, prepareJob, type NormalizedJobInput, type PreparedJob } from "./schema";

type Db = SupabaseClient<Database>;

export type IngestOutcome =
  | { status: "inserted"; jobId: string; relevance: string }
  | { status: "duplicate"; jobId: string; matchedOn: "source_id" | "canonical_url" | "fingerprint" }
  | { status: "invalid"; issues: { path: string; message: string }[] }
  | { status: "error"; message: string };

/**
 * Which door a job came in by (`jobs.submitted_via`). Provenance is set here,
 * by the server, never inferred from `source` or from missing fields: the
 * owner's own submissions are the ones made through the app's form.
 */

export type IngestOptions = {
  submittedVia: SubmittedVia;
  sourceRunId?: string;
  /** Reuse one matcher across a batch. */
  matcher?: Matcher;
  /** Reuse one eligibility profile across a batch. */
  eligibility?: EligibilityProfile;
};

const UNIQUE_VIOLATION = "23505";

async function findExisting(
  supabase: Db,
  userId: string,
  job: PreparedJob,
): Promise<{ row: Pick<Tables<"jobs">, "id" | "description">; matchedOn: "source_id" | "canonical_url" | "fingerprint" } | null> {
  const base = () => supabase.from("jobs").select("id, description").eq("user_id", userId).limit(1);

  if (job.externalId) {
    const { data } = await base().eq("source", job.source).eq("external_id", job.externalId).maybeSingle();
    if (data) return { row: data, matchedOn: "source_id" };
  }
  if (job.canonicalUrl) {
    const { data } = await base().eq("canonical_url", job.canonicalUrl).maybeSingle();
    if (data) return { row: data, matchedOn: "canonical_url" };
  }
  const { data } = await base().eq("fingerprint", job.fingerprint).maybeSingle();
  if (data) return { row: data, matchedOn: "fingerprint" };
  return null;
}

async function ensureCompany(supabase: Db, userId: string, job: PreparedJob): Promise<string | null> {
  const normalized = normalizeCompanyName(job.companyName) || job.companyName.toLowerCase();
  const existing = await supabase
    .from("companies")
    .select("id")
    .eq("user_id", userId)
    .eq("normalized_name", normalized)
    .maybeSingle();
  if (existing.data) return existing.data.id;

  const inserted = await supabase
    .from("companies")
    .insert({
      user_id: userId,
      name: job.companyName,
      normalized_name: normalized,
      website: job.companyWebsite ?? null,
      domain: domainFromUrl(job.companyWebsite),
    })
    .select("id")
    .single();
  if (inserted.data) return inserted.data.id;
  if (inserted.error?.code === UNIQUE_VIOLATION) {
    const again = await supabase.from("companies").select("id").eq("user_id", userId).eq("normalized_name", normalized).maybeSingle();
    return again.data?.id ?? null;
  }
  console.error("[ingest] company insert failed", inserted.error?.message);
  return null;
}

async function recordSighting(supabase: Db, userId: string, jobId: string, job: PreparedJob, sourceRunId?: string) {
  const { error } = await supabase.from("job_sightings").insert({
    user_id: userId,
    job_id: jobId,
    source: job.source,
    external_id: job.externalId ?? null,
    url: job.canonicalUrl,
    source_run_id: sourceRunId ?? null,
  });
  // A repeat sighting of the same (job, source, id, url) is expected on reruns.
  if (error && error.code !== UNIQUE_VIOLATION) console.error("[ingest] sighting failed", error.message);
}

/**
 * The single entry point for every job, whatever its source. Safe to rerun:
 * the same input yields the same job row and never a second copy.
 */
export async function ingestJob(
  supabase: Db,
  userId: string,
  input: NormalizedJobInput,
  options: IngestOptions,
): Promise<IngestOutcome> {
  const parsed = normalizedJobSchema.safeParse(input);
  if (!parsed.success) {
    return {
      status: "invalid",
      issues: parsed.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })),
    };
  }
  const job = prepareJob(parsed.data);

  try {
    const existing = await findExisting(supabase, userId, job);
    if (existing) {
      await touchExisting(supabase, existing.row, job);
      await recordSighting(supabase, userId, existing.row.id, job, options.sourceRunId);
      return { status: "duplicate", jobId: existing.row.id, matchedOn: existing.matchedOn };
    }

    const companyId = await ensureCompany(supabase, userId, job);
    const metadata: Record<string, Json> = {
      ...((job.metadata as Record<string, Json> | undefined) ?? {}),
      ...(job.inferred.length ? { inferred: job.inferred } : {}),
      ...(job.platformRef ? { platform: job.platformRef.platform, platform_id: job.platformRef.id } : {}),
    };

    const inserted = await supabase
      .from("jobs")
      .insert({
        user_id: userId,
        company_id: companyId,
        source: job.source,
        external_id: job.externalId ?? null,
        title: job.title,
        company_name: job.companyName,
        description: job.description ?? null,
        description_html: job.descriptionHtml ?? null,
        apply_url: job.applyUrl ?? job.sourceUrl ?? null,
        source_url: job.sourceUrl ?? null,
        canonical_url: job.canonicalUrl,
        location: job.location ?? null,
        workplace_type: job.workplaceType ?? null,
        employment_type: job.employmentType ?? null,
        experience_min: job.experienceMin ?? null,
        experience_max: job.experienceMax ?? null,
        salary_min: job.salaryMin === undefined ? null : Math.round(job.salaryMin),
        salary_max: job.salaryMax === undefined ? null : Math.round(job.salaryMax),
        salary_currency: job.salaryCurrency ?? null,
        salary_period: job.salaryPeriod ?? null,
        published_at: job.publishedAt?.toISOString() ?? null,
        expires_at: job.expiresAt?.toISOString() ?? null,
        fingerprint: job.fingerprint,
        submitted_via: options.submittedVia,
        source_metadata: metadata,
        raw: (job.raw as Json | undefined) ?? null,
      })
      .select("id")
      .single();

    if (inserted.error) {
      // Lost a race with a concurrent insert of the same job.
      if (inserted.error.code === UNIQUE_VIOLATION) {
        const again = await findExisting(supabase, userId, job);
        if (again) return { status: "duplicate", jobId: again.row.id, matchedOn: again.matchedOn };
      }
      return { status: "error", message: inserted.error.message };
    }

    const jobId = inserted.data.id;
    await recordSighting(supabase, userId, jobId, job, options.sourceRunId);

    let relevance = "review";
    try {
      const matcher = options.matcher ?? (await loadMatcher(supabase, userId));
      relevance = (await matchAndStore(supabase, userId, { id: jobId, title: job.title, description: job.description ?? null }, matcher)).relevance;
    } catch (e) {
      // The job is saved; matching can be rerun from Settings.
      console.error("[ingest] matching failed for", jobId, e instanceof Error ? e.message : e);
    }

    let eligibility: string | null = null;
    try {
      const profile = options.eligibility ?? (await loadEligibilityProfile(supabase, userId));
      eligibility = (await classifyAndStore(supabase, userId, { id: jobId, ...eligibilityFields(job) }, profile, null)).verdict;
    } catch (e) {
      // The job is saved; eligibility is re-checked whenever Settings are saved.
      console.error("[ingest] eligibility failed for", jobId, e instanceof Error ? e.message : e);
    }

    await supabase.from("activity_log").insert({
      user_id: userId,
      entity_type: "job",
      entity_id: jobId,
      job_id: jobId,
      action: "job.discovered",
      details: { source: job.source, relevance, eligibility, submitted_via: options.submittedVia },
    });

    return { status: "inserted", jobId, relevance };
  } catch (e) {
    return { status: "error", message: e instanceof Error ? e.message : String(e) };
  }
}

/** Mark a re-seen job and fill in a description it was missing. */
async function touchExisting(supabase: Db, row: Pick<Tables<"jobs">, "id" | "description">, job: PreparedJob) {
  const patch: Database["public"]["Tables"]["jobs"]["Update"] = { last_seen_at: new Date().toISOString() };
  const gainedDescription = !row.description && Boolean(job.description);
  if (gainedDescription) patch.description = job.description;
  const { error } = await supabase.from("jobs").update(patch).eq("id", row.id);
  if (error) console.error("[ingest] touch failed", error.message);
  if (gainedDescription) {
    // New text means new technologies: rematch.
    const { data } = await supabase
      .from("jobs")
      .select("id, title, description, user_id, location, workplace_type, source, raw")
      .eq("id", row.id)
      .single();
    if (data) {
      try {
        await matchAndStore(supabase, data.user_id, data, await loadMatcher(supabase, data.user_id));
        await classifyAndStore(supabase, data.user_id, data, await loadEligibilityProfile(supabase, data.user_id));
      } catch (e) {
        console.error("[ingest] rematch failed", e instanceof Error ? e.message : e);
      }
    }
  }
}

function eligibilityFields(job: PreparedJob) {
  return {
    title: job.title,
    location: job.location ?? null,
    workplace_type: job.workplaceType ?? null,
    description: job.description ?? null,
    source: job.source,
    raw: job.raw,
  };
}
