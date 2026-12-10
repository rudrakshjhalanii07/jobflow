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

export async function checkHnLinks(
  supabase: Db,
  userId: string,
  options: { write: boolean; fetch?: typeof fetch; deadline?: number; onProgress?: (done: number, total: number) => void },
): Promise<LinkCheckRow[]> {
  const { data: jobs, error } = await supabase
    .from("jobs")
    .select("id, title, company_name, external_id, apply_url, closed_at, source_metadata")
    .eq("user_id", userId)
    .eq("source", "hn")
    .order("created_at", { ascending: true });
  if (error) throw new Error(`Could not load HN jobs: ${error.message}`);

  const f = options.fetch ?? fetch;
  const ctx: LinkCheckContext = { fetch: f, web: newWebContext(f, 10_000), timeoutMs: 10_000, ashbyBoards: new Map() };
  const deadline = options.deadline ?? Date.now() + 15 * 60_000;
  let done = 0;

  return pool(jobs, 4, deadline, async (job) => {
    const { hn, link, result } = await checkHnJob(job, ctx);
    const meta = (job.source_metadata ?? {}) as Record<string, Json>;
    const previous = meta.link_check as { verdict?: string } | undefined;
    const action = linkAction(result, { closed_at: job.closed_at, closedByCheck: previous?.verdict === "closed" });

    if (options.write) await store(supabase, userId, job.id, meta, result, action);
    options.onProgress?.(++done, jobs.length);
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
