import { z } from "zod";
import { EMPLOYMENT_TYPES, JOB_SOURCES, SALARY_PERIODS, WORKPLACE_TYPES } from "@/lib/domain";
import { canonicalizeJobUrl, jobFingerprint } from "./normalize";
import { htmlToText, inferEmploymentType, inferExperience, inferWorkplaceType } from "./infer";

const emptyToUndefined = (v: unknown) => (typeof v === "string" && v.trim() === "" ? undefined : v);
const optionalText = (max: number) =>
  z.preprocess(emptyToUndefined, z.string().trim().max(max).optional());
const optionalUrl = z.preprocess(
  emptyToUndefined,
  z.url({ protocol: /^https?$/, message: "Must be an http(s) URL" }).max(2048).optional(),
);
const optionalNumber = z.preprocess(
  (v) => (v === "" || v === null ? undefined : v),
  z.coerce.number().finite().nonnegative().optional(),
);
const optionalDate = z.preprocess(emptyToUndefined, z.coerce.date().optional());

/**
 * The normalized job every source adapter produces. Manual entry, the n8n
 * webhook and the API adapters all go through this one shape.
 */
export const normalizedJobSchema = z
  .object({
    source: z.enum(JOB_SOURCES),
    externalId: optionalText(256),
    title: z.string().trim().min(1, "Title is required").max(300),
    companyName: z.string().trim().min(1, "Company is required").max(200),
    companyWebsite: optionalUrl,
    description: optionalText(100_000),
    descriptionHtml: optionalText(200_000),
    applyUrl: optionalUrl,
    sourceUrl: optionalUrl,
    location: optionalText(300),
    workplaceType: z.preprocess(emptyToUndefined, z.enum(WORKPLACE_TYPES).optional()),
    employmentType: z.preprocess(emptyToUndefined, z.enum(EMPLOYMENT_TYPES).optional()),
    experienceMin: optionalNumber,
    experienceMax: optionalNumber,
    salaryMin: optionalNumber,
    salaryMax: optionalNumber,
    salaryCurrency: z.preprocess(emptyToUndefined, z.string().trim().toUpperCase().length(3).optional()),
    salaryPeriod: z.preprocess(emptyToUndefined, z.enum(SALARY_PERIODS).optional()),
    publishedAt: optionalDate,
    expiresAt: optionalDate,
    metadata: z.record(z.string(), z.unknown()).optional(),
    raw: z.unknown().optional(),
  })
  .refine((j) => j.experienceMin === undefined || j.experienceMax === undefined || j.experienceMin <= j.experienceMax, {
    message: "Minimum experience is above maximum",
    path: ["experienceMax"],
  })
  .refine((j) => j.salaryMin === undefined || j.salaryMax === undefined || j.salaryMin <= j.salaryMax, {
    message: "Minimum salary is above maximum",
    path: ["salaryMax"],
  });

export type NormalizedJobInput = z.input<typeof normalizedJobSchema>;
export type NormalizedJob = z.output<typeof normalizedJobSchema>;

/** A validated job with everything derived that ingestion needs. */
export type PreparedJob = NormalizedJob & {
  description: string | undefined;
  canonicalUrl: string | null;
  fingerprint: string;
  platformRef: { platform: string; id: string } | null;
  inferred: string[];
};

/** Derive canonical URL, fingerprint and inferred fields. Pure. */
export function prepareJob(job: NormalizedJob): PreparedJob {
  const inferred: string[] = [];
  const description =
    job.description ?? (job.descriptionHtml ? htmlToText(job.descriptionHtml) || undefined : undefined);

  const identity = canonicalizeJobUrl(job.sourceUrl ?? job.applyUrl);

  let { workplaceType, employmentType, experienceMin, experienceMax } = job;
  if (!workplaceType) {
    const w = inferWorkplaceType([job.location, job.title].filter(Boolean).join(" "), description);
    if (w) {
      workplaceType = w;
      inferred.push("workplaceType");
    }
  }
  if (!employmentType) {
    const e = inferEmploymentType(job.title, description);
    if (e) {
      employmentType = e;
      inferred.push("employmentType");
    }
  }
  if (experienceMin === undefined && experienceMax === undefined) {
    const x = inferExperience(description);
    if (x) {
      experienceMin = x.min;
      experienceMax = x.max ?? undefined;
      inferred.push("experience");
    }
  }

  return {
    ...job,
    description,
    workplaceType,
    employmentType,
    experienceMin,
    experienceMax,
    canonicalUrl: identity?.canonicalUrl ?? null,
    platformRef: identity?.platform && identity.platformId ? { platform: identity.platform, id: identity.platformId } : null,
    fingerprint: jobFingerprint({
      companyName: job.companyName,
      title: job.title,
      location: job.location,
      workplaceType,
    }),
    inferred,
  };
}
