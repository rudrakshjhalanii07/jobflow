import { z } from "zod";
import type { Relevance, TechCategory } from "@/lib/domain";
import { TECHNOLOGIES, techLabel, type TechDefinition } from "./dictionary";
import { detectTechnologies, type DetectedTech } from "./extract";

export const matchSettingsSchema = z.object({
  /** Core technologies needed for "Highly relevant". */
  highlyRelevantMinCore: z.number().int().min(1).max(10).default(2),
  /** Core technologies that alone make a job "Relevant". */
  relevantMinCore: z.number().int().min(1).max(10).default(1),
  /** Secondary technologies that alone make a job "Relevant". */
  relevantMinSecondary: z.number().int().min(1).max(10).default(2),
  /** Below this many characters a description is "insufficient information". */
  minDescriptionLength: z.number().int().min(0).max(5000).default(200),
  /** What a required excluded technology does to the result. */
  excludedPolicy: z.enum(["ignore", "downgrade", "cap_review", "irrelevant"]).default("downgrade"),
  /** Count "nice to have" mentions towards matches (they never count as missing). */
  countOptionalMatches: z.boolean().default(true),
});
export type MatchSettings = z.infer<typeof matchSettingsSchema>;

export const DEFAULT_MATCH_SETTINGS: MatchSettings = matchSettingsSchema.parse({});

/** Read settings stored as JSON, falling back to defaults for anything invalid. */
export function parseMatchSettings(raw: unknown): MatchSettings {
  const parsed = matchSettingsSchema.safeParse(raw ?? {});
  return parsed.success ? parsed.data : DEFAULT_MATCH_SETTINGS;
}

export type ProfileTech = {
  slug: string;
  category: TechCategory;
  customLabel?: string | null;
  customAliases?: string[];
};

export type MatchResult = {
  relevance: Relevance;
  technologies: DetectedTech[];
  matchedCore: string[];
  matchedSecondary: string[];
  matchedLearning: string[];
  excludedHits: string[];
  missing: string[];
  reasons: string[];
};

const ROLE_TITLE =
  /\b(developer|engineer|engineering|full[\s-]?stack|front[\s-]?end|back[\s-]?end|mobile|software|programmer|sde|swe|web)\b/i;

/**
 * The title says what the job is; technologies in the text only say what the
 * company uses. A sales or product role at a TypeScript shop names TypeScript
 * too, so the title gates relevance:
 * - a title naming an engineering role: technologies decide, as before;
 * - a title naming another kind of role (sales, product, design, analysis,
 *   operations…): irrelevant, whatever the stack;
 * - a title naming no role ("Open roles", "Founding team"): at most Review.
 */
export const ENGINEERING_TITLE =
  /\b(developers?|devs?|engineers?|engineering|full[\s-]?stack|front[\s-]?end|back[\s-]?end|software|programmers?|sde|swe|web|mobile|android|ios|devops|sre|architect|cto|tech(nical)? lead|coder|hacker)\b/i;
export const OTHER_ROLE_TITLE =
  /\b(sales|account (executive|manager|director)|sdr|bdr|business development|customer success|customer support|support (specialist|agent|representative|associate)|marketing|marketer|recruit(er|ing)|talent|people (partner|operations|ops)|human resources|hr|finance|financial|accountant|accounting|controller|bookkeep\w*|legal|counsel|lawyer|paralegal|compliance|office manager|executive assistant|chief of staff|product manager|program manager|project manager|product owner|head of product|vp,? (of )?product|product lead|designer|ux researcher|researcher|analyst|copywriter|writer|content|community|partnerships?|strategy|operations|specialist|investor|underwriter|actuary|nurse|physician|clinician|technician|scientist)\b/i;
/**
 * German titles. Compounds carry the role at the end ("Softwareentwickler",
 * "Anlagenmechaniker"), so these match inside words. A business or project
 * "Entwickler" is not a software developer. Umlauts are spelled both ways.
 */
export const GERMAN_ENGINEERING_TITLE =
  /(?<![a-zäöüß])(?!(?:gesch(?:ä|ae)fts|business|personal|organisations|vertriebs|immobilien|projekt|produkt|marken|standort)entwickler)[a-zäöüß]*(?:entwickler|programmierer|informatiker|softwareingenieur|softwarearchitekt)/i;
export const GERMAN_OTHER_TITLE =
  /(?<![a-zäöüß])[a-zäöüß]*(?:vertrieb|verk(?:ä|ae)ufer|kundenberat|kundenservice|kundenbetreu|buchhalt|steuerfach|lohnbuchhalt|personalreferent|personalsachbearbeit|eink(?:ä|ae)ufer|elektriker|elektroniker|mechaniker|mechatroniker|monteur|bauleit|handwerk|disponent|sachbearbeit|kaufmann|kauffrau|kaufleute|assistenz|lagerist|lagermitarbeit|berufskraftfahrer|projektleit|projektkoordinat|auftragsmanagement|ausbildung zu(?:m|r))/i;

/** Titles that name no particular role: multi-role posts, "join us". */
const GENERIC_TITLE = /\b(open roles?|multiple roles|various roles|several roles|roles|positions|we'?re hiring|hiring|join (us|the team))\b/i;

/**
 * Product management titles. Checked before engineering, so "Product
 * Manager, Engineering Platform" is a product role; "Product Engineer",
 * "Product Designer" and "Product Marketing Manager" are not matched here.
 */
export const PRODUCT_TITLE =
  /\b(?:(?:senior|sr\.?|junior|jr\.?|associate|lead|principal|staff|group|founding|technical|growth|platform|ai|data)\s+)*(?:product\s+(?:manager|owner|lead|director)|head\s+of\s+product|(?:vp|vice\s+president|director),?\s+(?:of\s+)?product(?!\s+(?:design|marketing|engineering))|chief\s+product\s+officer)\b/i;

export type TitleKind = "engineering" | "product" | "other" | "generic" | "unknown";
export function titleKind(title: string): TitleKind {
  if (!title.trim()) return "generic";
  if (PRODUCT_TITLE.test(title)) return "product";
  if (ENGINEERING_TITLE.test(title) || GERMAN_ENGINEERING_TITLE.test(title)) return "engineering";
  if (OTHER_ROLE_TITLE.test(title) || GERMAN_OTHER_TITLE.test(title)) return "other";
  if (GENERIC_TITLE.test(title)) return "generic";
  return "unknown";
}

/** Kinds of role the owner can target. Engineering is judged by the stack, product by the title. */
export const ROLE_FAMILIES = ["engineering", "product"] as const;
export type RoleFamily = (typeof ROLE_FAMILIES)[number];

/**
 * Which role families the owner's target roles (Settings > Profile) ask
 * for. Each entry is read as a title. Entries that aren't roles
 * ("Contract / freelance", "Early-stage startup") are ignored. No family at
 * all means engineering, which is what JobFlow did before target roles
 * counted. Pure.
 */
export function roleFamilies(targetRoles: readonly string[] | null | undefined): RoleFamily[] {
  const out = new Set<RoleFamily>();
  for (const role of targetRoles ?? []) {
    const kind = titleKind(role);
    if (kind === "product" || kind === "engineering") out.add(kind);
  }
  if (out.size === 0) out.add("engineering");
  return ROLE_FAMILIES.filter((f) => out.has(f));
}

/** What makes a product role a strong fit for a founder and engineer: early stage, technical, building from scratch. */
const FOUNDER_FIT =
  /\b(founding|founder(?:'s)? (?:office|mindset|experience)|0\s*(?:→|->|to)\s*1|zero[\s-]to[\s-]one|early[\s-]stage|seed[\s-]stage|technical product|technical pm|developer (?:platform|tools|experience)|api platform)\b/i;

/**
 * The dictionary used for one profile: built-in technologies, plus the
 * user's custom aliases for them, plus custom technologies.
 */
export function buildDictionary(profile: ProfileTech[]): TechDefinition[] {
  const extras = new Map<string, ProfileTech>();
  for (const p of profile) {
    if ((p.customAliases?.length ?? 0) > 0 || p.customLabel) extras.set(p.slug, p);
  }
  if (extras.size === 0) return TECHNOLOGIES;

  const known = new Set(TECHNOLOGIES.map((t) => t.slug));
  const dict = TECHNOLOGIES.map((t) => {
    const extra = extras.get(t.slug);
    if (!extra?.customAliases?.length) return t;
    return { ...t, patterns: [...t.patterns, { aliases: extra.customAliases }] };
  });
  for (const p of extras.values()) {
    if (known.has(p.slug)) continue;
    const aliases = [p.customLabel ?? p.slug, ...(p.customAliases ?? [])];
    dict.push({ slug: p.slug, label: p.customLabel ?? p.slug, group: "tooling", patterns: [{ aliases }] });
  }
  return dict;
}

const ORDER: Relevance[] = ["highly_relevant", "relevant", "review", "irrelevant"];
const lower = (r: Relevance): Relevance => ORDER[Math.min(ORDER.indexOf(r) + 1, ORDER.length - 1)];
const atMost = (r: Relevance, cap: Relevance): Relevance =>
  ORDER.indexOf(r) < ORDER.indexOf(cap) ? cap : r;

export function classify(
  input: { title: string; description?: string | null },
  detected: DetectedTech[],
  profile: ProfileTech[],
  settings: MatchSettings = DEFAULT_MATCH_SETTINGS,
  families: readonly RoleFamily[] = ["engineering"],
): MatchResult {
  const category = new Map(profile.map((p) => [p.slug, p.category]));
  const labels = new Map(profile.map((p) => [p.slug, techLabel(p.slug, p.customLabel)]));
  const label = (slug: string) => labels.get(slug) ?? techLabel(slug);

  const counted = settings.countOptionalMatches ? detected : detected.filter((d) => !d.optional);
  const required = detected.filter((d) => !d.optional);
  const inCat = (list: DetectedTech[], c: TechCategory) =>
    list.filter((d) => category.get(d.slug) === c).map((d) => d.slug);

  const matchedCore = inCat(counted, "core");
  const matchedSecondary = inCat(counted, "secondary");
  const matchedLearning = inCat(counted, "learning");
  const excludedHits = inCat(required, "excluded");
  const missing = required.filter((d) => !category.has(d.slug)).map((d) => d.slug);

  const descriptionLength = (input.description ?? "").trim().length;
  const thin = descriptionLength < settings.minDescriptionLength;
  const reasons: string[] = [];
  const names = (slugs: string[]) => slugs.map(label).join(", ");

  let relevance: Relevance;
  if (matchedCore.length >= settings.highlyRelevantMinCore) {
    relevance = "highly_relevant";
    reasons.push(`${matchedCore.length} core matches: ${names(matchedCore)}`);
  } else if (matchedCore.length >= settings.relevantMinCore) {
    relevance = "relevant";
    reasons.push(`Core match: ${names(matchedCore)}`);
  } else if (matchedSecondary.length >= settings.relevantMinSecondary) {
    relevance = "relevant";
    reasons.push(`${matchedSecondary.length} secondary matches: ${names(matchedSecondary)}`);
  } else if (matchedSecondary.length > 0 || matchedLearning.length > 0) {
    relevance = "review";
    reasons.push(`Partial match: ${names([...matchedSecondary, ...matchedLearning])}`);
  } else if (detected.length === 0 && (thin || ROLE_TITLE.test(input.title))) {
    relevance = "review";
    reasons.push(
      thin
        ? "Not enough description to judge the stack"
        : "Developer role, but no technologies named in the posting",
    );
  } else if (thin) {
    relevance = "review";
    reasons.push("Short description and no stack overlap");
  } else {
    relevance = "irrelevant";
    reasons.push(detected.length ? `No overlap with your stack (${names(detected.slice(0, 5).map((d) => d.slug))})` : "No technologies detected");
  }

  if (excludedHits.length > 0 && settings.excludedPolicy !== "ignore") {
    const before = relevance;
    if (settings.excludedPolicy === "downgrade") relevance = lower(relevance);
    if (settings.excludedPolicy === "cap_review") relevance = atMost(relevance, "review");
    if (settings.excludedPolicy === "irrelevant") relevance = "irrelevant";
    if (before !== relevance) reasons.push(`Requires excluded technology: ${names(excludedHits)}`);
  }

  const kind = titleKind(input.title);
  const title = input.title.trim().slice(0, 80);

  // A product role the owner targets: the title decides, not the stack (a PM
  // posting names technologies for other reasons, and an alert has no text).
  if (kind === "product" && families.includes("product")) {
    const fit = FOUNDER_FIT.exec(`${input.title}\n${input.description ?? ""}`)?.[0];
    const productReasons = [`Product role, one of your target roles: "${title}"`];
    if (fit) productReasons.push(`Early-stage or technical: "${fit}"`);
    if (matchedCore.length) productReasons.push(`Mentions your core stack: ${names(matchedCore)}`);
    return {
      relevance: fit || matchedCore.length ? "highly_relevant" : "relevant",
      technologies: detected,
      matchedCore,
      matchedSecondary,
      matchedLearning,
      excludedHits,
      missing,
      reasons: productReasons,
    };
  }
  if (kind === "product" && relevance !== "irrelevant") {
    relevance = "irrelevant";
    reasons.unshift(`Product role, not one of your target roles: "${title}"`);
  } else if (kind === "engineering" && !families.includes("engineering") && relevance !== "irrelevant") {
    relevance = "irrelevant";
    reasons.unshift(`Engineering role, not one of your target roles: "${title}"`);
  } else if (kind === "other" && relevance !== "irrelevant") {
    relevance = "irrelevant";
    reasons.unshift(`Not an engineering role: "${input.title.trim().slice(0, 80)}"`);
  } else if (kind === "unknown" && (relevance === "highly_relevant" || relevance === "relevant")) {
    relevance = "review";
    reasons.unshift("The title does not name an engineering role");
  }

  if (thin && relevance !== "review") reasons.push("Description is short; detection may be incomplete");

  return {
    relevance,
    technologies: detected,
    matchedCore,
    matchedSecondary,
    matchedLearning,
    excludedHits,
    missing,
    reasons,
  };
}

/** Detect and classify in one step. */
export function matchJob(
  input: { title: string; description?: string | null },
  profile: ProfileTech[],
  settings: MatchSettings = DEFAULT_MATCH_SETTINGS,
  families: readonly RoleFamily[] = ["engineering"],
): MatchResult {
  const detected = detectTechnologies(input, buildDictionary(profile));
  return classify(input, detected, profile, settings, families);
}
