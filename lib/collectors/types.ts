import type { NormalizedJobInput } from "@/lib/ingestion/schema";
import type { CompanyLead } from "@/lib/discovery/types";

/** Source types that have a collector. Must be values allowed by `source_configs.source_type`. */
export type CollectorType = "greenhouse" | "lever" | "ashby" | "workable" | "recruitee" | "personio" | "hn";

export type CollectContext = {
  fetch: typeof fetch;
  /** Aborts the HTTP request (time limit). */
  signal?: AbortSignal;
  /** Waits before each retry of a temporary failure (default 1 s, then 3 s). */
  retryDelaysMs?: number[];
};

export type CollectedBatch = {
  /** Jobs in the normalized ingestion shape, ready for `ingestJob`. */
  jobs: NormalizedJobInput[];
  /** Postings the board returned that could not be read, one message each. */
  problems: string[];
  /** Companies the source points at (opportunity sources such as HN); the resolver looks for their boards. */
  leads?: CompanyLead[];
  /** The board's own name, when the ATS reports it in the same answer (Workable, Recruitee, Personio). An identity signal. */
  boardName?: string | null;
};

/**
 * One job board API. An adapter only fetches and maps: it never touches the
 * database, so it can be tested with a fake `fetch`. Ingestion, dedup and
 * matching happen in `lib/ingestion`, the same as for every other source.
 */
export interface SourceAdapter {
  type: CollectorType;
  /** Validate a `source_configs.config` value; throws `CollectorError` with a readable message. */
  checkConfig(raw: unknown): void;
  /** Fetch every open posting on the configured board. Throws `CollectorError` on failure. */
  collect(rawConfig: unknown, ctx: CollectContext): Promise<CollectedBatch>;
}

/** A failure worth showing on the run as it is (bad config, board not found, HTTP error). */
export class CollectorError extends Error {
  override name = "CollectorError";
}
