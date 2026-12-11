// Closing postings that disappear from their board (docs/ARCHITECTURE.md,
// "Screening before storing"): a job missing from its board on two
// consecutive complete runs gets `jobs.closed_at`; if it comes back, it is
// reopened. The rule is pure (`boardKey`, `closingCutoff`); `closeMissing`
// applies it.
//
// No extra state is needed: every complete run stamps `last_seen_at` on the
// board's postings, so a job whose `last_seen_at` is older than the start of
// the board's previous complete run was missing from that run and this one.

import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/database.types";

type Db = SupabaseClient<Database>;

/**
 * Margin for clock skew between the app (which stamps `last_seen_at`) and the
 * database (which stamps `source_runs.started_at`). Runs are hours apart.
 */
export const SKEW_MARGIN_MS = 10 * 60_000;

/** Most jobs closed or reopened in one request. */
const ID_CHUNK = 100;

/**
 * Which jobs belong to a board: the `source_metadata` field each mapper
 * writes, with this config's value. Null for sources that are not boards
 * (HN is a monthly thread, not a list of open postings) or a config without
 * the key.
 */
export function boardKey(sourceType: string, config: unknown): { field: string; value: string } | null {
  const field = ({ greenhouse: "board", lever: "site", ashby: "org", workable: "account", recruitee: "company", personio: "company" } as Record<string, string>)[sourceType];
  if (!field || !config || typeof config !== "object") return null;
  const value = (config as Record<string, unknown>)[field];
  return typeof value === "string" && value ? { field, value } : null;
}

/**
 * Jobs last seen before this instant were missing from the previous complete
 * run and the current one. Null when there was no previous complete run:
 * one miss is not enough.
 */
export function closingCutoff(previousRunStartedAt: string | null | undefined): string | null {
  if (!previousRunStartedAt) return null;
  const start = Date.parse(previousRunStartedAt);
  return Number.isNaN(start) ? null : new Date(start - SKEW_MARGIN_MS).toISOString();
}

/**
 * Reopen jobs from this source that are on the board again. Call with the
 * external ids the run just saw, before they are marked seen.
 */
export async function reopenSeen(supabase: Db, userId: string, source: string, externalIds: string[]): Promise<string[]> {
  const reopened: string[] = [];
  for (let i = 0; i < externalIds.length; i += ID_CHUNK) {
    const { data, error } = await supabase
      .from("jobs")
      .update({ closed_at: null })
      .eq("user_id", userId)
      .eq("source", source)
      .in("external_id", externalIds.slice(i, i + ID_CHUNK))
      .not("closed_at", "is", null)
      .select("id");
    if (error) throw new Error(`Could not reopen jobs: ${error.message}`);
    reopened.push(...data.map((r) => r.id));
  }
  if (reopened.length) await logActivity(supabase, userId, reopened, "job.reopened", { source });
  return reopened;
}

/**
 * Close this board's open jobs that were missing from the previous complete
 * run and from this one. Only call after a complete run: the board was
 * fetched and every posting on it was marked seen. Returns the closed ids.
 */
export async function closeMissing(
  supabase: Db,
  userId: string,
  config: { id: string; source_type: string; config: unknown },
  runId: string,
): Promise<string[]> {
  const key = boardKey(config.source_type, config.config);
  if (!key) return [];

  // The board's previous complete run. A failed run never fetched the board, so it doesn't count.
  const previous = await supabase
    .from("source_runs")
    .select("started_at")
    .eq("user_id", userId)
    .eq("source_config_id", config.id)
    .neq("id", runId)
    .in("status", ["success", "partial"])
    .not("finished_at", "is", null)
    .order("started_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (previous.error) throw new Error(`Could not load the previous run: ${previous.error.message}`);
  const cutoff = closingCutoff(previous.data?.started_at);
  if (!cutoff) return [];

  const closedAt = new Date().toISOString();
  const { data, error } = await supabase
    .from("jobs")
    .update({ closed_at: closedAt })
    .eq("user_id", userId)
    .eq("source", config.source_type)
    .eq(`source_metadata->>${key.field}`, key.value)
    .is("closed_at", null)
    .lt("last_seen_at", cutoff)
    .select("id");
  if (error) throw new Error(`Could not close missing jobs: ${error.message}`);
  const closed = data.map((r) => r.id);
  if (closed.length) await logActivity(supabase, userId, closed, "job.closed", { source: config.source_type, reason: "missing from board on two runs" });
  return closed;
}

async function logActivity(supabase: Db, userId: string, jobIds: string[], action: string, details: Record<string, string>) {
  const rows = jobIds.map((id) => ({ user_id: userId, entity_type: "job", entity_id: id, job_id: id, action, details }));
  const { error } = await supabase.from("activity_log").insert(rows);
  if (error) console.error("[collect] activity log failed", action, error.message);
}
