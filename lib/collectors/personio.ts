import { z } from "zod";
import type { EmploymentType } from "@/lib/domain";
import type { NormalizedJobInput } from "@/lib/ingestion/schema";
import { namesMatch } from "@/lib/discovery/ats";
import { boardSlug, getXml, joinLocations, parseConfig } from "./http";
import { CollectorError, type SourceAdapter } from "./types";
import { child, children, parseXml, textOf, toPlain, XmlError, type XmlNode } from "./xml";

/**
 * Personio's public XML job feed (no key), the one Personio documents for
 * listing a company's published positions on other sites:
 *   GET https://{company}.jobs.personio.de/xml?language=en
 * (the same feed answers on jobs.personio.com). A position written in one
 * language only has its text in that language's feed: `?language=en` leaves
 * a German-only posting without a description, the plain feed (the
 * company's default language) leaves an English-only one without. So the
 * English feed is read first and, when some positions came without text,
 * the default-language feed fills them in (a second request, only then). robots.txt on both hosts
 * allows everything. One answer holds every position (no pagination). An
 * unknown company answers 404; a company with nothing open, an empty list.
 * Personio's authenticated API is employer-only and is never used.
 *
 * `source_configs.config`: { "company": "personio", "companyName"?: "Personio" }.
 * The company is the name in <company>.jobs.personio.de.
 */
export const personioConfigSchema = z.object({
  company: boardSlug,
  /** Overrides the company name Personio reports (its legal entity, "Acme GmbH"). */
  companyName: z.string().trim().min(1).max(200).optional(),
});
export type PersonioConfig = z.infer<typeof personioConfigSchema>;

export function personioFeedUrl(company: string): string {
  return `https://${encodeURIComponent(company.toLowerCase())}.jobs.personio.de/xml?language=en`;
}

/** The feed in the company's default language (often German). */
export function personioDefaultFeedUrl(company: string): string {
  return `https://${encodeURIComponent(company.toLowerCase())}.jobs.personio.de/xml`;
}

export function personioPositionUrl(company: string, id: string): string {
  return `https://${company.toLowerCase()}.jobs.personio.de/job/${id}`;
}

/** Personio's employmentType (permanent, intern, trainee, working_student, freelance, fixed_term) with its schedule. */
export function personioEmployment(type: string | undefined, schedule: string | undefined): EmploymentType | undefined {
  const t = type?.toLowerCase();
  if (t === "intern" || t === "trainee") return "internship";
  if (t === "freelance") return "freelance";
  if (t === "working_student") return "part_time";
  if (t === "fixed_term") return "contract";
  const s = schedule?.toLowerCase();
  if (s === "full-time") return "full_time";
  if (s === "part-time") return "part_time";
  return undefined;
}

/** The posting's text: Personio's combined HTML, or its sections with their headings. */
function descriptionOf(position: XmlNode): string | undefined {
  const combined = textOf(position, "jobDescriptionCombined");
  if (combined) return combined;
  const sections = children(child(position, "jobDescriptions"), "jobDescription")
    .map((d) => {
      const name = textOf(d, "name");
      const value = textOf(d, "value");
      return value ? `${name ? `<h3>${name.replace(/</g, "&lt;")}</h3>` : ""}${value}` : "";
    })
    .filter(Boolean);
  return sections.length ? sections.join("\n") : undefined;
}

/** Map one `<position>` to the normalized job. Pure. */
export function mapPersonioPosition(
  position: XmlNode,
  config: PersonioConfig,
  boardName?: string | null,
  /** The text from the other language's feed, used when this one has none. */
  fallbackDescription?: string,
): NormalizedJobInput {
  const id = textOf(position, "id");
  const title = textOf(position, "name");
  if (!id || !/^\d+$/.test(id) || !title) throw new CollectorError("a position without id or name");

  const offices = [textOf(position, "office"), ...children(child(position, "additionalOffices"), "office").map((o) => o.text.trim())].filter(
    (o): o is string => Boolean(o),
  );
  const unique = [...new Set(offices)];
  const keywords = textOf(position, "keywords")
    ?.split(",")
    .map((k) => k.trim())
    .filter(Boolean);
  const raw = toPlain(position) as Record<string, unknown>;
  delete raw.jobDescriptions;
  delete raw.jobDescriptionCombined;

  return {
    source: "personio",
    externalId: id,
    title,
    companyName: config.companyName ?? boardName?.trim() ?? config.company,
    descriptionHtml: descriptionOf(position) ?? fallbackDescription,
    sourceUrl: personioPositionUrl(config.company, id),
    applyUrl: textOf(position, "applyUrl") ?? personioPositionUrl(config.company, id),
    // Personio gives office names only (cities, or "Remote"); no country.
    location: joinLocations(unique),
    // An office called "Remote" is the only workplace signal; the rest is inferred from the text.
    workplaceType: unique.length > 0 && unique.every((o) => /^remote\b/i.test(o)) ? "remote" : undefined,
    employmentType: personioEmployment(textOf(position, "employmentType"), textOf(position, "schedule")),
    publishedAt: textOf(position, "createdAt"),
    metadata: {
      company: config.company,
      ...(textOf(position, "subcompany") ? { subcompany: textOf(position, "subcompany") } : {}),
      ...(textOf(position, "department") ? { department: textOf(position, "department") } : {}),
      ...(textOf(position, "seniority") ? { seniority: textOf(position, "seniority") } : {}),
      ...(textOf(position, "yearsOfExperience") ? { yearsOfExperience: textOf(position, "yearsOfExperience") } : {}),
      ...(keywords?.length ? { keywords } : {}),
    },
    raw,
  };
}

/**
 * The board's name: the legal entity (`subcompany`) most positions name,
 * preferring one that names the company in the URL (a group lists its
 * subsidiaries: "1KOMMA5° Handwerk GmbH", "Heartbeat AI GmbH"). Pure.
 */
export function personioBoardName(subcompanies: string[], company: string): string | null {
  const counts = new Map<string, number>();
  for (const s of subcompanies) counts.set(s, (counts.get(s) ?? 0) + 1);
  const ranked = [...counts].sort((a, b) => b[1] - a[1]).map(([name]) => name);
  return ranked.find((name) => namesMatch(name, company)) ?? ranked[0] ?? null;
}

function parseFeed(xml: string): XmlNode {
  let root: XmlNode;
  try {
    root = parseXml(xml);
  } catch (e) {
    throw new CollectorError(`Personio's feed could not be read${e instanceof XmlError ? `: ${e.message}` : ""}`);
  }
  if (root.name !== "workzag-jobs") throw new CollectorError("Personio answered in an unexpected shape (no <workzag-jobs> list)");
  return root;
}

/** Each position's text in a feed, by position id. Pure. */
export function personioDescriptions(xml: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const position of children(parseFeed(xml), "position")) {
    const id = textOf(position, "id");
    const text = descriptionOf(position);
    if (id && text) out.set(id, text);
  }
  return out;
}

/**
 * Every position in a Personio feed, and the company name it reports.
 * `fallback` holds texts from the other language's feed, by id. Pure.
 */
export function readPersonioFeed(
  xml: string,
  config: PersonioConfig,
  fallback?: Map<string, string>,
): { jobs: NormalizedJobInput[]; problems: string[]; boardName: string | null } {
  const positions = children(parseFeed(xml), "position");
  const boardName = personioBoardName(
    positions.map((p) => textOf(p, "subcompany")).filter((s): s is string => Boolean(s)),
    config.company,
  );
  const jobs: NormalizedJobInput[] = [];
  const problems: string[] = [];
  for (const position of positions) {
    try {
      jobs.push(mapPersonioPosition(position, config, boardName, fallback?.get(textOf(position, "id") ?? "")));
    } catch (e) {
      problems.push(`Unreadable position ${textOf(position, "id") ?? "(no id)"}: ${e instanceof Error ? e.message : "invalid"}`);
    }
  }
  return { jobs, problems, boardName };
}

export const personio: SourceAdapter = {
  type: "personio",
  checkConfig(raw) {
    parseConfig(personioConfigSchema, raw, "Personio");
  },
  async collect(raw, ctx) {
    const config = parseConfig(personioConfigSchema, raw, "Personio");
    const xml = await getXml(
      personioFeedUrl(config.company),
      ctx,
      `Personio company "${config.company}" was not found. Use the name from <company>.jobs.personio.de.`,
    );
    const english = readPersonioFeed(xml, config);
    if (english.jobs.every((j) => j.descriptionHtml)) return english;
    // Some positions are written in another language only: their text is in the default-language feed.
    try {
      const other = await getXml(personioDefaultFeedUrl(config.company), ctx, `Personio company "${config.company}" was not found.`);
      return readPersonioFeed(xml, config, personioDescriptions(other));
    } catch (e) {
      const missing = english.jobs.filter((j) => !j.descriptionHtml).length;
      return {
        ...english,
        problems: [...english.problems, `${missing} positions have no English text and the default-language feed could not be read: ${e instanceof Error ? e.message : String(e)}`],
      };
    }
  },
};
