import { z } from "zod";
import type { EmploymentType, SalaryPeriod } from "@/lib/domain";
import type { NormalizedJobInput } from "@/lib/ingestion/schema";
import { boardSlug, getXml, joinLocations, parseConfig } from "./http";
import { CollectorError, type SourceAdapter } from "./types";
import { child, children, parseXml, textOf, toPlain, XmlError, type XmlNode } from "./xml";

/**
 * Recruitee's public XML job feed (no key):
 *   GET https://{company}.recruitee.com/api/feeds/offers.xml
 * Recruitee documents it for job boards, one per company, every published
 * offer with its description. The Careers Site JSON API (`/api/offers/`)
 * needs an employer-issued token from 10 Feb 2027 and Recruitee says the
 * XML feed is not covered by that token, so JobFlow reads only the feed.
 * robots.txt is checked like every other API (a company on its own domain
 * redirects robots.txt there; that file's rules apply).
 *
 * `source_configs.config`: { "company": "bunq", "companyName"?: "bunq" }.
 * The company is the name in <company>.recruitee.com.
 */
export const recruiteeConfigSchema = z.object({
  company: boardSlug,
  /** Overrides the company name Recruitee reports. */
  companyName: z.string().trim().min(1).max(200).optional(),
});
export type RecruiteeConfig = z.infer<typeof recruiteeConfigSchema>;

export function recruiteeFeedUrl(company: string): string {
  return `https://${encodeURIComponent(company.toLowerCase())}.recruitee.com/api/feeds/offers.xml`;
}

/** The offer's page on Recruitee's own host (redirects to a company's own domain). One canonical URL per offer. */
export function recruiteeOfferUrl(company: string, slug: string): string {
  return `https://${company.toLowerCase()}.recruitee.com/o/${slug}`;
}

/** employment_type_code values Recruitee uses: fulltime_permanent, parttime_fixed_term, freelance, internship... */
export function recruiteeEmployment(code: string | undefined): EmploymentType | undefined {
  if (!code) return undefined;
  const c = code.toLowerCase();
  if (c.includes("intern") || c.includes("trainee")) return "internship";
  if (c.includes("freelance")) return "freelance";
  if (c.includes("contractor")) return "contractor";
  if (c.includes("temporary")) return "temporary";
  if (c.includes("fixed_term")) return "contract";
  if (c.startsWith("fulltime")) return "full_time";
  if (c.startsWith("parttime")) return "part_time";
  return undefined;
}

const PERIODS: Record<string, SalaryPeriod> = { year: "year", yearly: "year", annual: "year", month: "month", monthly: "month", hour: "hour", hourly: "hour" };

type Place = { city?: string; region?: string; country?: string; code?: string };

function placesOf(offer: XmlNode): Place[] {
  const listed = children(child(offer, "locations"), "location").map((l) => ({
    city: textOf(l, "city"),
    region: textOf(l, "state"),
    country: textOf(l, "country"),
    code: textOf(l, "country_code")?.toUpperCase(),
  }));
  const top: Place = { city: textOf(offer, "city"), country: textOf(offer, "country"), code: textOf(offer, "country_code")?.toUpperCase() };
  return (listed.length ? listed : [top]).filter((p) => p.city || p.region || p.country);
}

/** "2026-12-10 12:42:17 UTC" -> ISO 8601. */
export function recruiteeTime(value: string | undefined): string | undefined {
  if (!value) return undefined;
  const m = value.match(/^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2})(?:\s*UTC|Z)?$/);
  return m ? `${m[1]}T${m[2]}Z` : value;
}

const yes = (node: XmlNode, name: string) => textOf(node, name) === "true";

/** Map one `<offer>` to the normalized job. Pure. */
export function mapRecruiteeOffer(offer: XmlNode, config: RecruiteeConfig): NormalizedJobInput {
  const id = textOf(offer, "id");
  const slug = textOf(offer, "slug");
  const title = textOf(offer, "title");
  if (!id || !slug || !title) throw new CollectorError("an offer without id, slug or title");

  const remote = yes(offer, "remote");
  const hybrid = yes(offer, "hybrid");
  const onsite = yes(offer, "on_site");
  const places = placesOf(offer);
  // A remote offer lists the cities it hires around; the countries are what limits it.
  const texts = remote
    ? places.map((p) => p.country).filter((c): c is string => Boolean(c)).map((c) => `Remote (${c})`)
    : places.map((p) => [p.city, p.region, p.country].filter(Boolean).join(", "));
  const location = joinLocations(texts) ?? (remote ? "Remote" : textOf(offer, "location"));
  const countries = [...new Set(places.map((p) => p.code).filter((c): c is string => Boolean(c)))];

  const salary = child(offer, "salary");
  const min = Number(textOf(salary, "min"));
  const max = Number(textOf(salary, "max"));
  const hasMin = textOf(salary, "min") !== undefined && Number.isFinite(min);
  const hasMax = textOf(salary, "max") !== undefined && Number.isFinite(max);
  const currency = textOf(salary, "currency");
  const period = PERIODS[textOf(salary, "period")?.toLowerCase() ?? ""];

  const description = [textOf(offer, "description"), textOf(offer, "requirements")].filter(Boolean).join("\n");
  const tags = children(child(offer, "tags"), "tag")
    .map((t) => t.text.trim())
    .filter(Boolean);
  const raw = toPlain(offer) as Record<string, unknown>;
  delete raw.description;
  delete raw.requirements;

  return {
    source: "recruitee",
    externalId: id,
    title,
    companyName: config.companyName ?? textOf(offer, "company_name") ?? config.company,
    descriptionHtml: description || undefined,
    sourceUrl: recruiteeOfferUrl(config.company, slug),
    applyUrl: textOf(offer, "apply_url") ?? textOf(offer, "careers_url"),
    location,
    // Recruitee sets one of the three flags; none set says nothing.
    workplaceType: remote ? "remote" : hybrid ? "hybrid" : onsite ? "onsite" : undefined,
    employmentType: recruiteeEmployment(textOf(offer, "employment_type_code")),
    salaryMin: hasMin && hasMax && min > max ? undefined : hasMin ? min : undefined,
    salaryMax: hasMin && hasMax && min > max ? undefined : hasMax ? max : undefined,
    salaryCurrency: (hasMin || hasMax) && currency && /^[A-Za-z]{3}$/.test(currency) ? currency : undefined,
    salaryPeriod: hasMin || hasMax ? period : undefined,
    publishedAt: recruiteeTime(textOf(offer, "published_at") ?? textOf(offer, "created_at")),
    expiresAt: recruiteeTime(textOf(offer, "close_at")),
    metadata: {
      company: config.company,
      slug,
      ...(textOf(offer, "careers_url") ? { careersUrl: textOf(offer, "careers_url") } : {}),
      ...(textOf(offer, "department") ? { department: textOf(offer, "department") } : {}),
      ...(textOf(offer, "category") ? { category: textOf(offer, "category") } : {}),
      ...(countries.length ? { countries } : {}),
      ...(tags.length ? { tags } : {}),
    },
    raw,
  };
}

/** Every offer in a Recruitee feed, and the company name it reports. Pure. */
export function readRecruiteeFeed(xml: string, config: RecruiteeConfig): { jobs: NormalizedJobInput[]; problems: string[]; boardName: string | null } {
  let root: XmlNode;
  try {
    root = parseXml(xml);
  } catch (e) {
    throw new CollectorError(`Recruitee's feed could not be read${e instanceof XmlError ? `: ${e.message}` : ""}`);
  }
  if (root.name !== "offers") throw new CollectorError("Recruitee answered in an unexpected shape (no <offers> list)");
  const jobs: NormalizedJobInput[] = [];
  const problems: string[] = [];
  const names = new Map<string, number>();
  for (const offer of children(root, "offer")) {
    try {
      jobs.push(mapRecruiteeOffer(offer, config));
      const name = textOf(offer, "company_name");
      if (name) names.set(name, (names.get(name) ?? 0) + 1);
    } catch (e) {
      problems.push(`Unreadable offer ${textOf(offer, "id") ?? "(no id)"}: ${e instanceof Error ? e.message : "invalid"}`);
    }
  }
  const boardName = [...names].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
  return { jobs, problems, boardName };
}

export const recruitee: SourceAdapter = {
  type: "recruitee",
  checkConfig(raw) {
    parseConfig(recruiteeConfigSchema, raw, "Recruitee");
  },
  async collect(raw, ctx) {
    const config = parseConfig(recruiteeConfigSchema, raw, "Recruitee");
    const xml = await getXml(
      recruiteeFeedUrl(config.company),
      ctx,
      `Recruitee company "${config.company}" was not found. Use the name from <company>.recruitee.com.`,
    );
    return readRecruiteeFeed(xml, config);
  },
};
