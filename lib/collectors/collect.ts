import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database, Json, Tables } from "@/lib/supabase/database.types";
import { loadMatcher, type Matcher } from "@/lib/matching/service";
import { ingestJob } from "@/lib/ingestion/ingest";
import type { NormalizedJobInput } from "@/lib/ingestion/schema";
import { adapterFor } from "./index";
import { CollectorError } from "./types";

type Db = SupabaseClient<Database>;
type SourceConfig = Pick<Tables<"source_configs">, "id" | "source_type" | "name" | "config">;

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
  counts?: { fetched: number; inserted: number; duplicate: number; errors: number; deferred: number };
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

/** The owner's enabled configs that have a collector, least recently run first. */
export async function loadDueConfigs(supabase: Db, userId: string, configId?: string): Promise<SourceConfig[]> {
  let query = supabase
    .from("source_configs")
    .select("id, source_type, name, config")
    .eq("user_id", userId)
    .eq("enabled", true)
    .order("last_run_at", { ascending: true, nullsFirst: true });
  if (configId) query = query.eq("id", configId);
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
    results.push(await collectOne(supabase, userId, config, options, matcher));
  }
  return results;
}

async function collectOne(
  supabase: Db,
  userId: string,
  config: SourceConfig,
  options: CollectOptions,
  matcher: Matcher,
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

  try {
    const batch = await adapter.collect(config.config, {
      fetch: options.fetch ?? fetch,
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    fetched = batch.jobs.length;
    for (const message of batch.problems) errors.push({ message });

    // Postings already stored from this source: mark them seen in bulk
    // instead of running each through ingestion again.
    const source = adapter.type;
    const known = await knownExternalIds(supabase, userId, source, batch.jobs);
    await touchKnown(supabase, userId, source, [...known]);
    duplicate += known.size;

    const fresh = batch.jobs.filter((j) => {
      const id = externalIdOf(j);
      return !id || !known.has(id);
    });
    let next = 0;
    const worker = async () => {
      while (next < fresh.length) {
        if (Date.now() > options.deadline) return;
        const job = fresh[next++];
        const outcome = await ingestJob(supabase, userId, job, { sourceRunId: runId, matcher });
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
  } catch (e) {
    const message = e instanceof CollectorError ? e.message : `Unexpected error: ${e instanceof Error ? e.message : String(e)}`;
    if (!(e instanceof CollectorError)) console.error("[collect]", config.source_type, config.name, e);
    errors.push({ message });
  }

  const saved = inserted + duplicate;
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
        error_count: errors.length,
        errors: errors.slice(0, MAX_STORED_ERRORS) as unknown as NonNullable<Json>,
      })
      .eq("id", runId),
    supabase.from("source_configs").update({ last_run_at: finishedAt, last_status: status }).eq("id", config.id),
  ]);
  if (finish.error) console.error("[collect] could not finish run", runId, finish.error.message);
  if (stamp.error) console.error("[collect] could not stamp source", config.id, stamp.error.message);

  return {
    ...base,
    runId,
    status,
    counts: { fetched, inserted, duplicate, errors: errors.length, deferred },
    ...(errors.length ? { message: errors[0].message } : {}),
  };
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
      continue;
    }
    for (const row of data) if (row.external_id) known.add(row.external_id);
  }
  return known;
}

async function touchKnown(supabase: Db, userId: string, source: string, ids: string[]) {
  const now = new Date().toISOString();
  for (const part of chunks(ids, ID_CHUNK)) {
    const { error } = await supabase
      .from("jobs")
      .update({ last_seen_at: now })
      .eq("user_id", userId)
      .eq("source", source)
      .in("external_id", part);
    if (error) console.error("[collect] touch failed", error.message);
  }
}
