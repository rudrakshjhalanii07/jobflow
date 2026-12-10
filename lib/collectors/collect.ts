import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database, Json, Tables } from "@/lib/supabase/database.types";
import type { EligibilityProfile } from "@/lib/eligibility/classify";
import { loadEligibilityProfile } from "@/lib/eligibility/service";
import { loadMatcher, type Matcher } from "@/lib/matching/service";
import { ingestJob } from "@/lib/ingestion/ingest";
import { canonicalizeJobUrl } from "@/lib/ingestion/normalize";
import type { NormalizedJobInput } from "@/lib/ingestion/schema";
import { screenJob, screenKey, type Screening } from "@/lib/discovery/screen";
import { knownScreened, recordScreened, touchScreened, upsertLeads, type ScreenedRow } from "@/lib/discovery/store";
import { adapterFor } from "./index";
import { HOUR, nextCadence } from "./cadence";
import { closeMissing, reopenSeen } from "./closing";
import { CollectorError } from "./types";

type Db = SupabaseClient<Database>;
type SourceConfig = Pick<Tables<"source_configs">, "id" | "source_type" | "name" | "config" | "status" | "verified_at" | "last_yield_at" | "created_at">;

/** Per board request. */
const FETCH_TIMEOUT_MS = 30_000;
/** Ids per `in (...)` filter; keeps the PostgREST URL short. */
const ID_CHUNK = 100;
/** New jobs ingested at once. Ingestion is race-safe (unique indexes + fallbacks). */
const CONCURRENCY = 4;
const MAX_STORED_ERRORS = 50;

export type RunStatus = "success" | "partial" | "failed";
type RunError = { externalId?: string; message: string };

export type SourceResult = {
  configId: string;
  name: string;
  sourceType: string;
  runId?: string;
  status: RunStatus | "skipped" | "deferred";
  counts?: {
    fetched: number;
    inserted: number;
    duplicate: number;
    /** Left out of jobs by the screen (irrelevant or not open to the owner); recorded in screened_postings. */
    screenedOut: number;
    /** Postings on the board right now that are relevant AND open to the owner. */
    relevantAndOpen: number;
    leadsAdded: number;
    /** Jobs closed because they were missing from the board on this run and the previous complete one. */
    closed: number;
    /** Closed jobs that are on the board again. */
    reopened: number;
    errors: number;
    deferred: number;
  };
  message?: string;
};

export type CollectOptions = {
  trigger: "schedule" | "manual";
  /** Collect only this config (manual runs). */
  configId?: string;
  /** Epoch ms after which no new work starts; unfinished jobs wait for the next run. */
  deadline: number;
  fetch?: typeof fetch;
};

/** The owner's active configs that are due (or the one asked for), least recently run first. */
export async function loadDueConfigs(supabase: Db, userId: string, configId?: string): Promise<SourceConfig[]> {
  let query = supabase
    .from("source_configs")
    .select("id, source_type, name, config, status, verified_at, last_yield_at, created_at")
    .eq("user_id", userId)
    .order("last_run_at", { ascending: true, nullsFirst: true });
  // A manual run of one source works in any status except rejected; scheduled runs take active, due sources.
  if (configId) query = query.eq("id", configId).neq("status", "rejected");
  else query = query.eq("status", "active").or(`next_run_at.is.null,next_run_at.lte.${new Date().toISOString()}`);
  const { data, error } = await query;
  if (error) throw new Error(`Could not load sources: ${error.message}`);
  return data;
}

/**
 * Collect every enabled source for one user. Each source is one row in
 * `source_runs`; one failing board never stops the others. Safe to run
 * repeatedly or concurrently: jobs already stored are only marked as seen.
 */
export async function collectAll(supabase: Db, userId: string, options: CollectOptions): Promise<SourceResult[]> {
  const configs = await loadDueConfigs(supabase, userId, options.configId);
  const results: SourceResult[] = [];
  let matcher: Matcher | undefined;
  let eligibility: EligibilityProfile | undefined;

  for (const config of configs) {
    const base = { configId: config.id, name: config.name, sourceType: config.source_type };
    const adapter = adapterFor(config.source_type);
    if (!adapter) {
      results.push({ ...base, status: "skipped", message: `No collector for ${config.source_type} yet` });
      continue;
    }
    if (Date.now() > options.deadline) {
      results.push({ ...base, status: "deferred", message: "Time limit reached; runs next time" });
      continue;
    }
    matcher ??= await loadMatcher(supabase, userId);
    eligibility ??= await loadEligibilityProfile(supabase, userId);
    results.push(await collectOne(supabase, userId, config, options, matcher, eligibility));
  }
  return results;
}

async function collectOne(
  supabase: Db,
  userId: string,
  config: SourceConfig,
  options: CollectOptions,
  matcher: Matcher,
  eligibility: EligibilityProfile,
): Promise<SourceResult> {
  const base = { configId: config.id, name: config.name, sourceType: config.source_type };
  const adapter = adapterFor(config.source_type)!;

  const created = await supabase
    .from("source_runs")
    .insert({
      user_id: userId,
      source_config_id: config.id,
      source_type: config.source_type,
      trigger: options.trigger,
      status: "running",
    })
    .select("id")
    .single();
  if (created.error) return { ...base, status: "failed", message: `Could not start the run: ${created.error.message}` };
  const runId = created.data.id;

  const errors: RunError[] = [];
  let fetched = 0;
  let inserted = 0;
  let duplicate = 0;
  let deferred = 0;

  let screenedOut = 0;
  let strongNow = 0;
  let leadsAdded = 0;
  let closed = 0;
  let reopened = 0;
  /** The board was fetched and every posting already stored was marked seen: missing jobs can be closed. */
  let complete = false;

  try {
    const batch = await adapter.collect(config.config, {
      fetch: options.fetch ?? fetch,
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    fetched = batch.jobs.length;
    for (const message of batch.problems) errors.push({ message });

    // Opportunity sources also name companies; the resolver looks for their boards.
    if (batch.leads?.length) {
      try {
        leadsAdded = (await upsertLeads(supabase, userId, batch.leads)).added;
      } catch (e) {
        errors.push({ message: `Could not store company leads: ${e instanceof Error ? e.message : String(e)}` });
      }
    }

    // Screen every posting (pure and fast): relevance and eligibility, each by its own classifier.
    const key = screenKey(matcher, eligibility);
    const screenings = new Map<NormalizedJobInput, Screening | null>();
    for (const job of batch.jobs) {
      const s = screenJob(job, matcher, eligibility);
      screenings.set(job, s);
      if (s?.strong) strongNow++;
    }

    // Postings already stored from this source: mark them seen in bulk
    // instead of running each through ingestion again.
    const source = adapter.type;
    const { known, ok: lookedUp } = await knownExternalIds(supabase, userId, source, batch.jobs);
    try {
      reopened = (await reopenSeen(supabase, userId, source, [...known])).length;
    } catch (e) {
      errors.push({ message: e instanceof Error ? e.message : String(e) });
    }
    const touched = await touchKnown(supabase, userId, source, [...known]);
    complete = lookedUp && touched;
    duplicate += known.size;

    const unknown = batch.jobs.filter((j) => {
      const id = externalIdOf(j);
      return !id || !known.has(id);
    });

    // Postings screened out before with the same rules and profile: only mark them seen.
    const prevScreened = await knownScreened(supabase, userId, source, unknown.map(externalIdOf).filter((id): id is string => Boolean(id)));
    const stillOut: string[] = [];
    const toRecord: ScreenedRow[] = [];
    const fresh: NormalizedJobInput[] = [];
    for (const job of unknown) {
      const id = externalIdOf(job);
      const s = screenings.get(job);
      if (id && prevScreened.get(id) === key) {
        stillOut.push(id);
        screenedOut++;
        continue;
      }
      if (id && s && !s.keep) {
        toRecord.push({
          source,
          externalId: id,
          canonicalUrl: canonicalizeJobUrl((job.sourceUrl ?? job.applyUrl) as string | undefined)?.canonicalUrl ?? null,
          companyName: String(job.companyName),
          title: String(job.title),
          location: (job.location as string | undefined) ?? null,
          screening: s,
        });
        screenedOut++;
        continue;
      }
      fresh.push(job);
    }
    await touchScreened(supabase, userId, source, stillOut);
    await recordScreened(supabase, userId, config.id, key, toRecord);

    let next = 0;
    const worker = async () => {
      while (next < fresh.length) {
        if (Date.now() > options.deadline) return;
        const job = fresh[next++];
        const outcome = await ingestJob(supabase, userId, job, { submittedVia: "collector", sourceRunId: runId, matcher, eligibility });
        if (outcome.status === "inserted") inserted++;
        else if (outcome.status === "duplicate") duplicate++;
        else
          errors.push({
            externalId: externalIdOf(job),
            message:
              outcome.status === "invalid"
                ? outcome.issues.map((i) => (i.path ? `${i.path}: ${i.message}` : i.message)).join("; ")
                : outcome.message,
          });
      }
    };
    await Promise.all(Array.from({ length: Math.min(CONCURRENCY, fresh.length) }, worker));
    deferred = fresh.length - Math.min(next, fresh.length);
    if (deferred > 0) errors.push({ message: `Time limit reached: ${deferred} new postings left for the next run` });

    if (complete) {
      try {
        closed = (await closeMissing(supabase, userId, config, runId)).length;
      } catch (e) {
        errors.push({ message: e instanceof Error ? e.message : String(e) });
      }
    }
  } catch (e) {
    const message = e instanceof CollectorError ? e.message : `Unexpected error: ${e instanceof Error ? e.message : String(e)}`;
    if (!(e instanceof CollectorError)) console.error("[collect]", config.source_type, config.name, e);
    errors.push({ message });
  }

  const saved = inserted + duplicate + screenedOut;
  const status: RunStatus = errors.length === 0 ? "success" : saved === 0 && deferred === 0 ? "failed" : "partial";

  const finishedAt = new Date().toISOString();
  const [finish, stamp] = await Promise.all([
    supabase
      .from("source_runs")
      .update({
        status,
        finished_at: finishedAt,
        fetched_count: fetched,
        inserted_count: inserted,
        duplicate_count: duplicate,
        updated_count: closed + reopened,
        error_count: errors.length,
        errors: errors.slice(0, MAX_STORED_ERRORS) as unknown as NonNullable<Json>,
      })
      .eq("id", runId),
    supabase.from("source_configs").update(sourcePatch(config, status, finishedAt, strongNow, fetched)).eq("id", config.id),
  ]);
  if (finish.error) console.error("[collect] could not finish run", runId, finish.error.message);
  if (stamp.error) console.error("[collect] could not stamp source", config.id, stamp.error.message);

  return {
    ...base,
    runId,
    status,
    counts: { fetched, inserted, duplicate, screenedOut, relevantAndOpen: strongNow, leadsAdded, closed, reopened, errors: errors.length, deferred },
    ...(errors.length ? { message: errors[0].message } : {}),
  };
}

function sourcePatch(config: SourceConfig, status: RunStatus, finishedAt: string, strongNow: number, fetched: number) {
  const patch: Database["public"]["Tables"]["source_configs"]["Update"] = { last_run_at: finishedAt, last_status: status };
  // A failed fetch says nothing about the board's postings: retry on the normal schedule, don't change its lifecycle.
  if (status === "failed") {
    patch.next_run_at = new Date(Date.parse(finishedAt) + 2 * HOUR).toISOString();
    return patch;
  }
  const cadence = nextCadence({
    now: Date.parse(finishedAt),
    strongNow,
    lastYieldAt: config.last_yield_at,
    verifiedAt: config.verified_at,
    createdAt: config.created_at,
    sourceType: config.source_type,
  });
  patch.next_run_at = cadence.nextRunAt;
  if (strongNow > 0) patch.last_yield_at = finishedAt;
  patch.stats = { postings: fetched, relevant_and_open: strongNow, checked_at: finishedAt };
  if (cadence.dormant && config.status === "active") patch.status = "dormant";
  return patch;
}

function externalIdOf(job: NormalizedJobInput): string | undefined {
  return typeof job.externalId === "string" && job.externalId ? job.externalId : undefined;
}

function chunks<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

async function knownExternalIds(supabase: Db, userId: string, source: string, jobs: NormalizedJobInput[]) {
  const ids = [...new Set(jobs.map(externalIdOf).filter((id): id is string => Boolean(id)))];
  const known = new Set<string>();
  let ok = true;
  for (const part of chunks(ids, ID_CHUNK)) {
    const { data, error } = await supabase
      .from("jobs")
      .select("external_id")
      .eq("user_id", userId)
      .eq("source", source)
      .in("external_id", part);
    // On a failed lookup, fall back to full ingestion, which dedups anyway.
    if (error) {
      console.error("[collect] known-id lookup failed", error.message);
      ok = false;
      continue;
    }
    for (const row of data) if (row.external_id) known.add(row.external_id);
  }
  return { known, ok };
}

/** Mark stored postings as seen on this run. False if any update failed. */
async function touchKnown(supabase: Db, userId: string, source: string, ids: string[]): Promise<boolean> {
  let ok = true;
  const now = new Date().toISOString();
  for (const part of chunks(ids, ID_CHUNK)) {
    const { error } = await supabase
      .from("jobs")
      .update({ last_seen_at: now })
      .eq("user_id", userId)
      .eq("source", source)
      .in("external_id", part);
    if (error) {
      console.error("[collect] touch failed", error.message);
      ok = false;
    }
  }
  return ok;
}
