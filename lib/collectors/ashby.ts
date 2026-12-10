import { z } from "zod";
import type { EmploymentType, SalaryPeriod, WorkplaceType } from "@/lib/domain";
import type { NormalizedJobInput } from "@/lib/ingestion/schema";
import { boardSlug, getJson, parseConfig, withoutKeys } from "./http";
import { CollectorError, type SourceAdapter } from "./types";

/**
 * Ashby Job Posting API (public, no key):
 * GET https://api.ashbyhq.com/posting-api/job-board/{org}?includeCompensation=true
 *
 * `source_configs.config`: { "org": "ramp", "companyName": "Ramp" }.
 * The org is the slug in jobs.ashbyhq.com/<org>. Ashby does not return the
 * company's name, so the config carries it.
 */
export const ashbyConfigSchema = z.object({
  org: boardSlug,
  companyName: z.string().trim().min(1, "companyName is required for Ashby").max(200),
});
export type AshbyConfig = z.infer<typeof ashbyConfigSchema>;

const postalAddress = z
  .object({
    addressCountry: z.string().nullish(),
    addressRegion: z.string().nullish(),
    addressLocality: z.string().nullish(),
  })
  .loose();
const address = z.object({ postalAddress: postalAddress.nullish() }).loose();

const compensationComponent = z
  .object({
    compensationType: z.string().nullish(),
    interval: z.string().nullish(),
    currencyCode: z.string().nullish(),
    minValue: z.number().nullish(),
    maxValue: z.number().nullish(),
  })
  .loose();

const ashbyJobSchema = z
  .object({
    id: z.string().min(1),
    title: z.string(),
    department: z.string().nullish(),
    team: z.string().nullish(),
    employmentType: z.string().nullish(),
    location: z.string().nullish(),
    secondaryLocations: z.array(z.object({ location: z.string().nullish(), address: address.nullish() }).loose()).nullish(),
    publishedAt: z.string().nullish(),
    isListed: z.boolean().nullish(),
    isRemote: z.boolean().nullish(),
    workplaceType: z.string().nullish(),
    address: address.nullish(),
    jobUrl: z.string(),
    applyUrl: z.string().nullish(),
    descriptionHtml: z.string().nullish(),
    descriptionPlain: z.string().nullish(),
    compensation: z.object({ summaryComponents: z.array(compensationComponent).nullish() }).loose().nullish(),
  })
  .loose();
export type AshbyJob = z.infer<typeof ashbyJobSchema>;

const envelopeSchema = z.object({ jobs: z.array(z.unknown()) }).loose();

export function ashbyBoardUrl(org: string): string {
  return `https://api.ashbyhq.com/posting-api/job-board/${encodeURIComponent(org)}?includeCompensation=true`;
}

const EMPLOYMENT: Record<string, EmploymentType> = {
  fulltime: "full_time",
  parttime: "part_time",
  intern: "internship",
  contract: "contract",
  temporary: "temporary",
};

const WORKPLACE: Record<string, WorkplaceType> = { remote: "remote", hybrid: "hybrid", onsite: "onsite" };

const SALARY_INTERVAL: Record<string, SalaryPeriod> = { "1 YEAR": "year", "1 MONTH": "month", "1 HOUR": "hour" };

/** Every place a posting lists, primary first, without repeats. */
export function ashbyLocations(job: AshbyJob): string[] {
  const all = [job.location, ...(job.secondaryLocations ?? []).map((s) => s.location)]
    .map((l) => l?.trim())
    .filter((l): l is string => Boolean(l));
  return [...new Set(all)];
}

/** Map one Ashby posting to the normalized job. Pure. */
export function mapAshbyJob(job: AshbyJob, config: AshbyConfig): NormalizedJobInput {
  const locations = ashbyLocations(job);
  const workplace = job.workplaceType ? WORKPLACE[job.workplaceType.toLowerCase().replace(/[^a-z]/g, "")] : undefined;
  const salary = (job.compensation?.summaryComponents ?? []).find(
    (c) => c.compensationType === "Salary" && c.interval && SALARY_INTERVAL[c.interval] && (c.minValue != null || c.maxValue != null),
  );
  const countries = [
    job.address?.postalAddress?.addressCountry,
    ...(job.secondaryLocations ?? []).map((s) => s.address?.postalAddress?.addressCountry),
  ].filter((c): c is string => Boolean(c));

  return {
    source: "ashby",
    externalId: job.id,
    title: job.title.trim(),
    companyName: config.companyName,
    descriptionHtml: job.descriptionHtml ?? undefined,
    description: job.descriptionHtml ? undefined : (job.descriptionPlain ?? undefined),
    sourceUrl: job.jobUrl,
    applyUrl: job.applyUrl ?? job.jobUrl,
    location: locations.length ? locations.join(" / ") : undefined,
    // Ashby's isRemote is true for hybrid roles with a remote option; the workplace type is the precise field.
    workplaceType: workplace ?? (job.isRemote ? "remote" : undefined),
    employmentType: job.employmentType ? EMPLOYMENT[job.employmentType.toLowerCase()] : undefined,
    ...(salary
      ? {
          salaryMin: salary.minValue ?? undefined,
          salaryMax: salary.maxValue ?? undefined,
          salaryCurrency: salary.currencyCode ?? undefined,
          salaryPeriod: SALARY_INTERVAL[salary.interval!],
        }
      : {}),
    publishedAt: job.publishedAt ?? undefined,
    metadata: {
      org: config.org,
      ...(job.department ? { department: job.department } : {}),
      ...(job.team ? { team: job.team } : {}),
      ...(countries.length ? { countries: [...new Set(countries)] } : {}),
    },
    raw: withoutKeys(job, ["descriptionHtml", "descriptionPlain"]),
  };
}

export const ashby: SourceAdapter = {
  type: "ashby",
  checkConfig(raw) {
    parseConfig(ashbyConfigSchema, raw, "Ashby");
  },
  async collect(raw, ctx) {
    const config = parseConfig(ashbyConfigSchema, raw, "Ashby");
    const body = await getJson(
      ashbyBoardUrl(config.org),
      ctx,
      `Ashby board "${config.org}" was not found. Use the name from jobs.ashbyhq.com/<org>.`,
    );
    const envelope = envelopeSchema.safeParse(body);
    if (!envelope.success) throw new CollectorError("Ashby answered in an unexpected shape (no jobs list)");

    const jobs: NormalizedJobInput[] = [];
    const problems: string[] = [];
    for (const item of envelope.data.jobs) {
      const parsed = ashbyJobSchema.safeParse(item);
      if (!parsed.success) {
        const id = item && typeof item === "object" && "id" in item ? String((item as { id: unknown }).id) : "(no id)";
        problems.push(`Unreadable posting ${id}: ${parsed.error.issues[0]?.message ?? "invalid"}`);
        continue;
      }
      // Unlisted postings are reachable by link only; the company does not advertise them.
      if (parsed.data.isListed === false) continue;
      jobs.push(mapAshbyJob(parsed.data, config));
    }
    return { jobs, problems };
  },
};
