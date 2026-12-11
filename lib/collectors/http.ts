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

/** GET a public JSON API, with clear errors for "not found" and other failures. */
export async function getJson(url: string, ctx: CollectContext, notFound: string): Promise<unknown> {
  // Every source respects its host's robots.txt, documented API or not.
  if (!(await apiAllowedByRobots(url, ctx.fetch))) {
    throw new CollectorError(`${new URL(url).host}/robots.txt does not allow JobFlow to read ${new URL(url).pathname}`);
  }
  let response: Response;
  try {
    response = await ctx.fetch(url, {
      headers: { accept: "application/json", "user-agent": USER_AGENT },
      signal: ctx.signal,
      cache: "no-store",
    });
  } catch (e) {
    const reason = e instanceof Error && (e.name === "TimeoutError" || e.name === "AbortError") ? "timed out" : "failed";
    throw new CollectorError(`Request to ${new URL(url).host} ${reason}${e instanceof Error && reason === "failed" ? `: ${e.message}` : ""}`);
  }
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
