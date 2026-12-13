// Runs the apply-link check (./link-check.ts) over one user's HN jobs and,
// when asked to write, records each verdict in `source_metadata.link_check`,
// closes jobs with closing evidence and reopens ones the check had closed
// whose evidence is gone. "unknown" never changes a job's open/closed state.

import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database, Json } from "@/lib/supabase/database.types";
import { checkHnJob, type LinkCheckContext, type LinkVerdict } from "./link-check";
import { pool } from "./resolve";
import { newWebContext } from "./web";

type Db = SupabaseClient<Database>;

export type LinkCheckRow = {
  id: string;
  title: string;
  company_name: string;
  apply_url: string | null;
  closed_at: string | null;
  /** What this run did to the job (or would do, in a dry run). */
  action: "close" | "reopen" | "flag" | "none";
  hn: LinkVerdict;
  link: LinkVerdict | null;
  result: LinkVerdict;
};

/** What the check does with a job, given its verdict and current state. Pure. */
export function linkAction(result: LinkVerdict, job: { closed_at: string | null; closedByCheck: boolean }): LinkCheckRow["action"] {
  if (result.verdict === "closed") return job.closed_at ? "none" : "close";
  if (result.verdict === "unknown") return "none";
  // Open or a broken link: undo a close only this check made.
  if (job.closed_at && job.closedByCheck) return "reopen";
  return result.verdict === "link_broken" ? "flag" : "none";
}

/** When the check last looked at a job (a verdict or an attempt), or null if never. */
function lastLookedAt(meta: unknown): number | null {
  const lc = (meta as { link_check?: { checked_at?: unknown; last_attempt_at?: unknown } } | null)?.link_check;
  const times = [lc?.checked_at, lc?.last_attempt_at].map((t) => (typeof t === "string" ? Date.parse(t) : NaN)).filter((t) => !Number.isNaN(t));
  return times.length ? Math.max(...times) : null;
}

/**
 * Never-checked jobs first, then the longest since their last check, so a run
 * cut short by its time limit picks up where the last one stopped. Pure.
 */
export function leastRecentlyChecked<T extends { source_metadata: unknown; created_at?: string }>(jobs: T[]): T[] {
  return jobs
    .map((job, index) => ({ job, index, at: lastLookedAt(job.source_metadata) }))
    .sort((a, b) => (a.at ?? -Infinity) - (b.at ?? -Infinity) || a.index - b.index)
    .map((x) => x.job);
}

export async function checkHnLinks(
  supabase: Db,
  userId: string,
  options: { write: boolean; fetch?: typeof fetch; deadline?: number; onProgress?: (done: number, total: number) => void },
): Promise<LinkCheckRow[]> {
  const { data: jobs, error } = await supabase
    .from("jobs")
    .select("id, title, company_name, external_id, apply_url, closed_at, source_metadata, created_at")
    .eq("user_id", userId)
    .eq("source", "hn")
    .order("created_at", { ascending: true });
  if (error) throw new Error(`Could not load HN jobs: ${error.message}`);

  const ordered = leastRecentlyChecked(jobs);
  const f = options.fetch ?? fetch;
  const ctx: LinkCheckContext = { fetch: f, web: newWebContext(f, 10_000), timeoutMs: 10_000, ashbyBoards: new Map() };
  const deadline = options.deadline ?? Date.now() + 15 * 60_000;
  let done = 0;

  return pool(ordered, 4, deadline, async (job) => {
    const { hn, link, result } = await checkHnJob(job, ctx);
    const meta = (job.source_metadata ?? {}) as Record<string, Json>;
    const previous = meta.link_check as { verdict?: string } | undefined;
    const action = linkAction(result, { closed_at: job.closed_at, closedByCheck: previous?.verdict === "closed" });

    if (options.write) await store(supabase, userId, job.id, meta, result, action);
    options.onProgress?.(++done, ordered.length);
    return { id: job.id, title: job.title, company_name: job.company_name, apply_url: job.apply_url, closed_at: job.closed_at, action, hn, link, result };
  });
}

async function store(supabase: Db, userId: string, jobId: string, meta: Record<string, Json>, result: LinkVerdict, action: LinkCheckRow["action"]) {
  const now = new Date().toISOString();
  const previous = meta.link_check as Record<string, Json> | undefined;
  // An unknown result keeps the last real verdict; it only notes the attempt.
  const linkCheck: Record<string, Json> =
    result.verdict === "unknown" && previous
      ? { ...previous, last_attempt_at: now, last_attempt: result.reason }
      : { verdict: result.verdict, reason: result.reason, evidence: result.evidence ?? null, checked_at: now };

  const patch: Database["public"]["Tables"]["jobs"]["Update"] = { source_metadata: { ...meta, link_check: linkCheck } };
  if (action === "close") patch.closed_at = now;
  if (action === "reopen") patch.closed_at = null;
  const { error } = await supabase.from("jobs").update(patch).eq("id", jobId).eq("user_id", userId);
  if (error) throw new Error(`Could not update job ${jobId}: ${error.message}`);

  if (action === "close" || action === "reopen") {
    const { error: logError } = await supabase.from("activity_log").insert({
      user_id: userId,
      entity_type: "job",
      entity_id: jobId,
      job_id: jobId,
      action: action === "close" ? "job.closed" : "job.reopened",
      details: { source: "hn", reason: result.reason, evidence: result.evidence ?? null },
    });
    if (logError) console.error("[link-check] activity log failed", logError.message);
  }
}

export type LinkCheckSummary = { checked: number; close: number; reopen: number; flag: number; unknown: number };

/** Counts for a run, as logged (activity_log `link_check.run`) and shown in the daily digest. Pure. */
export function summarizeLinkCheck(rows: Pick<LinkCheckRow, "action" | "result">[]): LinkCheckSummary {
  const count = (a: LinkCheckRow["action"]) => rows.filter((r) => r.action === a).length;
  return { checked: rows.length, close: count("close"), reopen: count("reopen"), flag: count("flag"), unknown: rows.filter((r) => r.result.verdict === "unknown").length };
}
