import { z } from "zod";
import type { NormalizedJobInput } from "@/lib/ingestion/schema";
import { boardSlug, getJson, parseConfig, unescapeHtml, withoutKeys } from "./http";
import { CollectorError, type SourceAdapter } from "./types";

/**
 * Greenhouse Job Board API (public, no key):
 * GET https://boards-api.greenhouse.io/v1/boards/{board}/jobs?content=true
 *
 * `source_configs.config`: { "board": "vercel", "companyName"?: "Vercel" }.
 * The board is the slug in job-boards.greenhouse.io/<board>.
 */
export const greenhouseConfigSchema = z.object({
  board: boardSlug,
  /** Overrides the company name Greenhouse reports. */
  companyName: z.string().trim().min(1).max(200).optional(),
});
export type GreenhouseConfig = z.infer<typeof greenhouseConfigSchema>;

const named = z.object({ name: z.string().nullish() }).loose();

const greenhouseJobSchema = z
  .object({
    id: z.number().int(),
    title: z.string(),
    absolute_url: z.string(),
    company_name: z.string().nullish(),
    location: named.nullish(),
    content: z.string().nullish(),
    first_published: z.string().nullish(),
    updated_at: z.string().nullish(),
    departments: z.array(named).nullish(),
    offices: z.array(named).nullish(),
  })
  .loose();
export type GreenhouseJob = z.infer<typeof greenhouseJobSchema>;

const envelopeSchema = z.object({ jobs: z.array(z.unknown()) }).loose();

export function greenhouseBoardUrl(board: string): string {
  return `https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(board)}/jobs?content=true`;
}

/** Map one Greenhouse posting to the normalized job. Pure. */
export function mapGreenhouseJob(job: GreenhouseJob, config: GreenhouseConfig): NormalizedJobInput {
  const departments = (job.departments ?? []).map((d) => d.name).filter((n): n is string => Boolean(n));
  return {
    source: "greenhouse",
    externalId: String(job.id),
    title: job.title,
    companyName: config.companyName ?? job.company_name ?? config.board,
    descriptionHtml: job.content ? unescapeHtml(job.content) : undefined,
    sourceUrl: job.absolute_url,
    applyUrl: job.absolute_url,
    location: job.location?.name ?? undefined,
    publishedAt: job.first_published ?? job.updated_at ?? undefined,
    metadata: {
      board: config.board,
      ...(departments.length ? { departments } : {}),
      ...(job.updated_at ? { updated_at: job.updated_at } : {}),
    },
    raw: withoutKeys(job, ["content"]),
  };
}

export const greenhouse: SourceAdapter = {
  type: "greenhouse",
  checkConfig(raw) {
    parseConfig(greenhouseConfigSchema, raw, "Greenhouse");
  },
  async collect(raw, ctx) {
    const config = parseConfig(greenhouseConfigSchema, raw, "Greenhouse");
    const body = await getJson(
      greenhouseBoardUrl(config.board),
      ctx,
      `Greenhouse board "${config.board}" was not found. Use the name from job-boards.greenhouse.io/<board>.`,
    );
    const envelope = envelopeSchema.safeParse(body);
    if (!envelope.success) throw new CollectorError("Greenhouse answered in an unexpected shape (no jobs list)");

    const jobs: NormalizedJobInput[] = [];
    const problems: string[] = [];
    for (const item of envelope.data.jobs) {
      const parsed = greenhouseJobSchema.safeParse(item);
      if (parsed.success) jobs.push(mapGreenhouseJob(parsed.data, config));
      else problems.push(`Unreadable posting ${describeItem(item)}: ${parsed.error.issues[0]?.message ?? "invalid"}`);
    }
    return { jobs, problems };
  },
};

function describeItem(item: unknown): string {
  const id = item && typeof item === "object" && "id" in item ? (item as { id: unknown }).id : undefined;
  return typeof id === "number" || typeof id === "string" ? String(id) : "(no id)";
}
