import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database, Json } from "@/lib/supabase/database.types";
import { loadEligibilityProfile } from "@/lib/eligibility/service";
import { loadMatcher } from "@/lib/matching/service";
import { ingestJob, type IngestOutcome } from "./ingest";
import type { NormalizedJobInput } from "./schema";
import type { IngestRequest } from "./webhook";

type Db = SupabaseClient<Database>;

const UNIQUE_VIOLATION = "23505";
/** Errors kept on a run; the counts still cover every failure. */
const MAX_STORED_ERRORS = 50;

export type RunStatus = "success" | "partial" | "failed";

export type BatchResult =
  | {
      status: RunStatus;
      runId: string;
      replayed: boolean;
      counts: { fetched: number; inserted: number; duplicate: number; errors: number };
      errors: { index: number; message: string }[];
    }
  | { status: "error"; message: string };

function describe(outcome: IngestOutcome): string | null {
  if (outcome.status === "invalid") return outcome.issues.map((i) => (i.path ? `${i.path}: ${i.message}` : i.message)).join("; ");
  if (outcome.status === "error") return outcome.message;
  return null;
}

/**
 * Ingest a batch for one user and record it as a source run. A repeat call
 * with the same idempotency key returns the first run's result unchanged.
 */
export async function runIngestBatch(supabase: Db, userId: string, request: IngestRequest): Promise<BatchResult> {
  const created = await supabase
    .from("source_runs")
    .insert({
      user_id: userId,
      source_type: request.sourceType,
      trigger: request.trigger,
      idempotency_key: request.idempotencyKey ?? null,
      status: "running",
      fetched_count: request.jobs.length,
    })
    .select("id")
    .single();

  if (created.error) {
    if (created.error.code === UNIQUE_VIOLATION && request.idempotencyKey) {
      const prior = await supabase
        .from("source_runs")
        .select("id, status, fetched_count, inserted_count, duplicate_count, error_count, errors")
        .eq("user_id", userId)
        .eq("idempotency_key", request.idempotencyKey)
        .single();
      if (prior.data) {
        return {
          status: prior.data.status === "running" ? "partial" : (prior.data.status as RunStatus),
          runId: prior.data.id,
          replayed: true,
          counts: {
            fetched: prior.data.fetched_count,
            inserted: prior.data.inserted_count,
            duplicate: prior.data.duplicate_count,
            errors: prior.data.error_count,
          },
          errors: Array.isArray(prior.data.errors) ? (prior.data.errors as { index: number; message: string }[]) : [],
        };
      }
    }
    return { status: "error", message: `Could not start the run: ${created.error.message}` };
  }

  const runId = created.data.id;
  const matcher = await loadMatcher(supabase, userId);
  const eligibility = await loadEligibilityProfile(supabase, userId);
  let inserted = 0;
  let duplicate = 0;
  const errors: { index: number; message: string }[] = [];

  for (const [index, job] of request.jobs.entries()) {
    const outcome = await ingestJob(supabase, userId, job as NormalizedJobInput, { submittedVia: "ingest_webhook", sourceRunId: runId, matcher, eligibility });
    if (outcome.status === "inserted") inserted++;
    else if (outcome.status === "duplicate") duplicate++;
    else errors.push({ index, message: describe(outcome) ?? "Unknown error" });
  }

  const ok = inserted + duplicate;
  const status: RunStatus = errors.length === 0 ? "success" : ok === 0 ? "failed" : "partial";

  const finished = await supabase
    .from("source_runs")
    .update({
      status,
      finished_at: new Date().toISOString(),
      inserted_count: inserted,
      duplicate_count: duplicate,
      error_count: errors.length,
      errors: errors.slice(0, MAX_STORED_ERRORS) as unknown as NonNullable<Json>,
    })
    .eq("id", runId);
  if (finished.error) console.error("[ingest] could not finish run", runId, finished.error.message);

  return {
    status,
    runId,
    replayed: false,
    counts: { fetched: request.jobs.length, inserted, duplicate, errors: errors.length },
    errors,
  };
}
