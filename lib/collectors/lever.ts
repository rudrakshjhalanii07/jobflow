import { z } from "zod";
import type { EmploymentType, SalaryPeriod, WorkplaceType } from "@/lib/domain";
import type { NormalizedJobInput } from "@/lib/ingestion/schema";
import { boardSlug, getJson, parseConfig, withoutKeys } from "./http";
import { CollectorError, type SourceAdapter } from "./types";

/**
 * Lever Postings API (public, no key):
 * GET https://api.lever.co/v0/postings/{site}?mode=json   (EU: api.eu.lever.co)
 *
 * `source_configs.config`: { "site": "palantir", "companyName": "Palantir", "region"?: "eu" }.
 * The site is the slug in jobs.lever.co/<site>. Lever does not return the
 * company's name, so the config carries it.
 */
export const leverConfigSchema = z.object({
  site: boardSlug,
  companyName: z.string().trim().min(1, "companyName is required for Lever").max(200),
  region: z.enum(["global", "eu"]).default("global"),
});
export type LeverConfig = z.infer<typeof leverConfigSchema>;

const leverPostingSchema = z
  .object({
    id: z.string().min(1),
    text: z.string(),
    hostedUrl: z.string(),
    applyUrl: z.string().nullish(),
    createdAt: z.number().nullish(),
    country: z.string().nullish(),
    workplaceType: z.string().nullish(),
    categories: z
      .object({
        commitment: z.string().nullish(),
        department: z.string().nullish(),
        team: z.string().nullish(),
        location: z.string().nullish(),
        allLocations: z.array(z.string()).nullish(),
      })
      .loose()
      .nullish(),
    description: z.string().nullish(),
    lists: z.array(z.object({ text: z.string().nullish(), content: z.string().nullish() }).loose()).nullish(),
    additional: z.string().nullish(),
    salaryRange: z
      .object({
        min: z.number().nullish(),
        max: z.number().nullish(),
        currency: z.string().nullish(),
        interval: z.string().nullish(),
      })
      .loose()
      .nullish(),
  })
  .loose();
export type LeverPosting = z.infer<typeof leverPostingSchema>;

/** Text fields kept out of `raw`: they make up the stored description. */
const TEXT_KEYS = [
  "description", "descriptionPlain", "descriptionBody", "descriptionBodyPlain",
  "opening", "openingPlain", "lists", "additional", "additionalPlain",
] as const;

export function leverPostingsUrl(config: Pick<LeverConfig, "site" | "region">): string {
  const host = config.region === "eu" ? "api.eu.lever.co" : "api.lever.co";
  return `https://${host}/v0/postings/${encodeURIComponent(config.site)}?mode=json`;
}

const WORKPLACE: Record<string, WorkplaceType> = { remote: "remote", hybrid: "hybrid", onsite: "onsite", "on-site": "onsite" };

/** Lever's free-text commitment ("Full-time", "Internship/Co-op", "Fixed-Term"). Unknown values are left to inference. */
export function leverEmploymentType(commitment: string | null | undefined): EmploymentType | undefined {
  const c = (commitment ?? "").toLowerCase();
  if (!c) return undefined;
  if (/intern|co-?op|apprentice/.test(c)) return "internship";
  if (/part[- ]?time/.test(c)) return "part_time";
  if (/freelanc/.test(c)) return "freelance";
  if (/contractor/.test(c)) return "contractor";
  if (/contract/.test(c)) return "contract";
  if (/fixed[- ]?term|temp/.test(c)) return "temporary";
  if (/full[- ]?time|permanent|regular/.test(c)) return "full_time";
  return undefined;
}

/**
 * Lever salary intervals. Bi-weekly and weekly pay have no matching period
 * and are left off rather than converted (the raw payload keeps them).
 */
const SALARY_PERIOD: Record<string, SalaryPeriod> = {
  "per-year-salary": "year",
  "per-month-salary": "month",
  "per-hour-wage": "hour",
};

/** Lever splits the body into description, titled lists and a closing section; join them as one document. */
export function leverDescriptionHtml(p: LeverPosting): string | undefined {
  const parts: string[] = [];
  if (p.description) parts.push(p.description);
  for (const list of p.lists ?? []) {
    if (!list.content && !list.text) continue;
    parts.push(`${list.text ? `<h3>${list.text}</h3>` : ""}<ul>${list.content ?? ""}</ul>`);
  }
  if (p.additional) parts.push(p.additional);
  return parts.length ? parts.join("\n") : undefined;
}

/** Map one Lever posting to the normalized job. Pure. */
export function mapLeverPosting(p: LeverPosting, config: LeverConfig): NormalizedJobInput {
  const cat = p.categories ?? {};
  const locations = cat.allLocations?.length ? cat.allLocations : cat.location ? [cat.location] : [];
  const salary = p.salaryRange;
  const period = salary?.interval ? SALARY_PERIOD[salary.interval] : undefined;
  const hasSalary = Boolean(period && (salary?.min != null || salary?.max != null));

  return {
    source: "lever",
    externalId: p.id,
    title: p.text,
    companyName: config.companyName,
    descriptionHtml: leverDescriptionHtml(p),
    sourceUrl: p.hostedUrl,
    applyUrl: p.applyUrl ?? p.hostedUrl,
    location: locations.length ? locations.join(" / ") : undefined,
    workplaceType: p.workplaceType ? WORKPLACE[p.workplaceType.toLowerCase()] : undefined,
    employmentType: leverEmploymentType(cat.commitment),
    ...(hasSalary
      ? {
          salaryMin: salary?.min ?? undefined,
          salaryMax: salary?.max ?? undefined,
          salaryCurrency: salary?.currency ?? undefined,
          salaryPeriod: period,
        }
      : {}),
    publishedAt: p.createdAt ? new Date(p.createdAt) : undefined,
    metadata: {
      site: config.site,
      ...(cat.team ? { team: cat.team } : {}),
      ...(cat.department ? { department: cat.department } : {}),
      ...(p.country ? { country: p.country } : {}),
    },
    raw: withoutKeys(p, TEXT_KEYS),
  };
}

export const lever: SourceAdapter = {
  type: "lever",
  checkConfig(raw) {
    parseConfig(leverConfigSchema, raw, "Lever");
  },
  async collect(raw, ctx) {
    const config = parseConfig(leverConfigSchema, raw, "Lever");
    const body = await getJson(
      leverPostingsUrl(config),
      ctx,
      `Lever site "${config.site}" was not found${config.region === "eu" ? " on the EU instance" : ""}. Use the name from jobs.lever.co/<site>${config.region === "eu" ? "" : ', or set "region": "eu" for jobs.eu.lever.co'}.`,
    );
    if (!Array.isArray(body)) throw new CollectorError("Lever answered in an unexpected shape (not a list of postings)");

    const jobs: NormalizedJobInput[] = [];
    const problems: string[] = [];
    for (const item of body) {
      const parsed = leverPostingSchema.safeParse(item);
      if (parsed.success) jobs.push(mapLeverPosting(parsed.data, config));
      else {
        const id = item && typeof item === "object" && "id" in item ? String((item as { id: unknown }).id) : "(no id)";
        problems.push(`Unreadable posting ${id}: ${parsed.error.issues[0]?.message ?? "invalid"}`);
      }
    }
    return { jobs, problems };
  },
};
