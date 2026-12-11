import { z } from "zod";
import type { EmploymentType } from "@/lib/domain";
import type { NormalizedJobInput } from "@/lib/ingestion/schema";
import { boardSlug, getJson, joinLocations, parseConfig, withoutKeys } from "./http";
import { CollectorError, type SourceAdapter } from "./types";

/**
 * Workable public jobs endpoint (no key), the one Workable's own help centre
 * gives for listing an account's published jobs:
 *   GET https://www.workable.com/api/accounts/{account}?details=true
 * which answers from apply.workable.com; JobFlow calls that host directly:
 *   GET https://apply.workable.com/api/v1/widget/accounts/{account}?details=true
 * robots.txt on both hosts allows it. One response holds every published
 * job (no pagination). The authenticated SPI v3 API is employer-only and is
 * never used.
 *
 * `source_configs.config`: { "account": "sumble-inc", "companyName"?: "Sumble" }.
 * The account is the name in apply.workable.com/<account> (or the legacy
 * <account>.workable.com).
 */
export const workableConfigSchema = z.object({
  account: boardSlug,
  /** Overrides the company name Workable reports. */
  companyName: z.string().trim().min(1).max(200).optional(),
});
export type WorkableConfig = z.infer<typeof workableConfigSchema>;

const locationSchema = z
  .object({
    country: z.string().nullish(),
    countryCode: z.string().nullish(),
    city: z.string().nullish(),
    region: z.string().nullish(),
  })
  .loose();

const workableJobSchema = z
  .object({
    title: z.string(),
    shortcode: z.string().min(1),
    employment_type: z.string().nullish(),
    telecommuting: z.boolean().nullish(),
    department: z.string().nullish(),
    function: z.string().nullish(),
    url: z.string(),
    shortlink: z.string().nullish(),
    application_url: z.string().nullish(),
    published_on: z.string().nullish(),
    created_at: z.string().nullish(),
    country: z.string().nullish(),
    city: z.string().nullish(),
    state: z.string().nullish(),
    locations: z.array(locationSchema).nullish(),
    description: z.string().nullish(),
  })
  .loose();
export type WorkableJob = z.infer<typeof workableJobSchema>;

const envelopeSchema = z.object({ name: z.string().nullish(), jobs: z.array(z.unknown()) }).loose();

export function workableBoardUrl(account: string): string {
  return `https://apply.workable.com/api/v1/widget/accounts/${encodeURIComponent(account)}?details=true`;
}

const EMPLOYMENT: Record<string, EmploymentType> = {
  fulltime: "full_time",
  parttime: "part_time",
  contract: "contract",
  contractor: "contractor",
  freelance: "freelance",
  temporary: "temporary",
  internship: "internship",
  intern: "internship",
};

type Place = { city?: string; region?: string; country?: string; code?: string };

function placesOf(job: WorkableJob): Place[] {
  const listed = (job.locations ?? []).map((l) => ({
    city: l.city?.trim() || undefined,
    region: l.region?.trim() || undefined,
    country: l.country?.trim() || undefined,
    code: l.countryCode?.trim().toUpperCase() || undefined,
  }));
  const top = { city: job.city?.trim() || undefined, region: job.state?.trim() || undefined, country: job.country?.trim() || undefined };
  const all = listed.length ? listed : [top];
  return all.filter((p) => p.city || p.region || p.country);
}

/** "Remote (United States)", "London, England, United Kingdom". */
function placeText(p: Place, remote: boolean): string {
  const text = [p.city, p.region, p.country].filter(Boolean).join(", ");
  return remote ? `Remote (${text})` : text;
}

/**
 * Workable lists a job once per location, all with the same shortcode
 * ("Business Development Representative", United States and Canada). One
 * job per shortcode, with every location. Pure.
 */
export function mergeByShortcode(jobs: WorkableJob[]): WorkableJob[] {
  const out = new Map<string, WorkableJob>();
  for (const job of jobs) {
    const prev = out.get(job.shortcode);
    if (!prev) {
      out.set(job.shortcode, { ...job, locations: placesOf(job).map((p) => ({ city: p.city, region: p.region, country: p.country, countryCode: p.code })) });
      continue;
    }
    const seen = new Set((prev.locations ?? []).map((l) => [l.city, l.region, l.country].join("|")));
    for (const p of placesOf(job)) {
      const key = [p.city, p.region, p.country].join("|");
      if (!seen.has(key)) {
        prev.locations = [...(prev.locations ?? []), { city: p.city, region: p.region, country: p.country, countryCode: p.code }];
        seen.add(key);
      }
    }
    prev.telecommuting = prev.telecommuting || job.telecommuting;
  }
  return [...out.values()];
}

/** Map one Workable job to the normalized job. Pure. */
export function mapWorkableJob(job: WorkableJob, config: WorkableConfig, boardName?: string | null): NormalizedJobInput {
  const remote = job.telecommuting === true;
  const places = placesOf(job);
  const location = joinLocations(places.map((p) => placeText(p, remote))) ?? (remote ? "Remote" : undefined);
  const countries = [...new Set(places.map((p) => p.code).filter((c): c is string => Boolean(c)))];
  const published = job.published_on ?? job.created_at;
  return {
    source: "workable",
    externalId: job.shortcode,
    title: job.title.trim(),
    companyName: config.companyName ?? boardName?.trim() ?? config.account,
    descriptionHtml: job.description ?? undefined,
    sourceUrl: job.url,
    applyUrl: job.application_url ?? job.url,
    location,
    // Workable's flag says remote is allowed; false says nothing about hybrid vs on-site.
    workplaceType: remote ? "remote" : undefined,
    employmentType: job.employment_type ? EMPLOYMENT[job.employment_type.toLowerCase().replace(/[^a-z]/g, "")] : undefined,
    publishedAt: published && /^\d{4}-\d{2}-\d{2}$/.test(published) ? `${published}T00:00:00Z` : (published ?? undefined),
    metadata: {
      account: config.account,
      ...(job.department ? { department: job.department } : {}),
      ...(job.function ? { function: job.function } : {}),
      ...(countries.length ? { countries } : {}),
    },
    raw: withoutKeys(job, ["description"]),
  };
}

export const workable: SourceAdapter = {
  type: "workable",
  checkConfig(raw) {
    parseConfig(workableConfigSchema, raw, "Workable");
  },
  async collect(raw, ctx) {
    const config = parseConfig(workableConfigSchema, raw, "Workable");
    const body = await getJson(
      workableBoardUrl(config.account),
      ctx,
      `Workable account "${config.account}" was not found. Use the name from apply.workable.com/<account>.`,
    );
    const envelope = envelopeSchema.safeParse(body);
    if (!envelope.success) throw new CollectorError("Workable answered in an unexpected shape (no jobs list)");

    const parsed: WorkableJob[] = [];
    const problems: string[] = [];
    for (const item of envelope.data.jobs) {
      const p = workableJobSchema.safeParse(item);
      if (p.success) parsed.push(p.data);
      else {
        const code = item && typeof item === "object" && "shortcode" in item ? String((item as { shortcode: unknown }).shortcode) : "(no shortcode)";
        problems.push(`Unreadable posting ${code}: ${p.error.issues[0]?.message ?? "invalid"}`);
      }
    }
    const boardName = envelope.data.name?.trim() || null;
    return { jobs: mergeByShortcode(parsed).map((j) => mapWorkableJob(j, config, boardName)), problems, boardName };
  },
};
