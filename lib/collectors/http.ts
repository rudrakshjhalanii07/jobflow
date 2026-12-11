import { z } from "zod";
import { apiAllowedByRobots } from "@/lib/discovery/web";
import { CollectorError, type CollectContext } from "./types";

const USER_AGENT = "JobFlow (self-hosted job search CRM)";

/** Board slugs as Greenhouse and Lever use them in their URLs. */
export const boardSlug = z
  .string()
  .trim()
  .min(1)
  .max(100)
  .regex(/^[A-Za-z0-9][A-Za-z0-9._-]*$/, "Use the board name from the job board URL (letters, digits, . _ -)");

/** Parse a source config with a schema, turning Zod issues into one readable error. */
export function parseConfig<T>(schema: z.ZodType<T>, raw: unknown, label: string): T {
  const parsed = schema.safeParse(raw);
  if (parsed.success) return parsed.data;
  const detail = parsed.error.issues.map((i) => (i.path.length ? `${i.path.join(".")}: ${i.message}` : i.message)).join("; ");
  throw new CollectorError(`Invalid ${label} config: ${detail}`);
}

/** HTTP answers worth one more try: rate limited, or the server briefly unavailable. */
const TEMPORARY = new Set([429, 502, 503, 504]);
const DEFAULT_RETRY_DELAYS_MS = [1_000, 3_000];
/** A Retry-After longer than this is not waited for: the run moves on and the board is retried on its next run. */
const MAX_RETRY_AFTER_MS = 10_000;

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason);
    const t = setTimeout(resolve, ms);
    signal?.addEventListener("abort", () => (clearTimeout(t), reject(signal.reason)), { once: true });
  });
}

/**
 * GET a public JSON API, with clear errors for "not found" and other failures.
 * Respects the host's robots.txt; retries a network error, 429 or 502-504 up
 * to twice (honouring a short Retry-After) within the request's time limit.
 */
export async function getJson(url: string, ctx: CollectContext, notFound: string): Promise<unknown> {
  // Every source respects its host's robots.txt, documented API or not.
  if (!(await apiAllowedByRobots(url, ctx.fetch))) {
    throw new CollectorError(`${new URL(url).host}/robots.txt does not allow JobFlow to read ${new URL(url).pathname}`);
  }
  const delays = ctx.retryDelaysMs ?? DEFAULT_RETRY_DELAYS_MS;
  let response: Response | undefined;
  for (let attempt = 0; ; attempt++) {
    let failure: CollectorError | null = null;
    let wait: number | undefined = delays[attempt];
    try {
      response = await ctx.fetch(url, {
        headers: { accept: "application/json", "user-agent": USER_AGENT },
        signal: ctx.signal,
        cache: "no-store",
      });
    } catch (e) {
      const timedOut = e instanceof Error && (e.name === "TimeoutError" || e.name === "AbortError");
      // Out of time: no retry.
      if (timedOut) throw new CollectorError(`Request to ${new URL(url).host} timed out`);
      failure = new CollectorError(`Request to ${new URL(url).host} failed${e instanceof Error ? `: ${e.message}` : ""}`);
    }
    if (!failure && response && TEMPORARY.has(response.status)) {
      failure = new CollectorError(`${new URL(url).host} answered HTTP ${response.status}`);
      const after = Number(response.headers.get("retry-after"));
      if (Number.isFinite(after) && after > 0) wait = after * 1000 > MAX_RETRY_AFTER_MS ? undefined : Math.max(wait ?? 0, after * 1000);
    }
    if (!failure) break;
    if (wait === undefined || ctx.signal?.aborted) throw failure;
    await response?.body?.cancel().catch(() => {});
    try {
      await sleep(wait, ctx.signal);
    } catch {
      throw failure;
    }
  }
  response = response!;
  if (response.status === 404) throw new CollectorError(notFound);
  if (!response.ok) throw new CollectorError(`${new URL(url).host} answered HTTP ${response.status}`);
  try {
    return await response.json();
  } catch {
    throw new CollectorError(`${new URL(url).host} did not answer with JSON`);
  }
}

/** Greenhouse escapes its HTML once (`&lt;p&gt;`); undo that, leaving inner entities for htmlToText. */
export function unescapeHtml(s: string): string {
  return s
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&#x27;|&apos;/gi, "'")
    .replace(/&amp;/g, "&");
}

/** Drop the bulky text fields from a payload kept as `raw`: the description is stored on its own. */
export function withoutKeys(obj: Record<string, unknown>, keys: readonly string[]): Record<string, unknown> {
  return Object.fromEntries(Object.entries(obj).filter(([k]) => !keys.includes(k)));
}
