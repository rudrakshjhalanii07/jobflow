// Screening automatically found postings before they are stored
// (docs/ARCHITECTURE.md, "Screening before storing"). Relevance (technical
// fit, lib/matching) and eligibility (can the owner take the job,
// lib/eligibility) are judged separately, by their own classifiers, and
// reported separately. A posting is left out of the jobs table only when one
// of them clearly fails: relevance "irrelevant" or eligibility "not
// eligible". Review / unclear postings are stored and shown in their own tab.
// Jobs the owner submits are never screened.

import { createHash } from "node:crypto";
import type { Eligibility, Relevance } from "@/lib/domain";
import { classifyEligibility, ELIGIBILITY_RULE_VERSION, type EligibilityProfile } from "@/lib/eligibility/classify";
import { RULE_VERSION } from "@/lib/matching/dictionary";
import type { Matcher } from "@/lib/matching/service";
import { normalizedJobSchema, prepareJob, type NormalizedJobInput } from "@/lib/ingestion/schema";

export type Screening = {
  keep: boolean;
  relevance: Relevance;
  /** Null until the owner has said where they may work. */
  eligibility: Eligibility | null;
  /** Why it was left out (empty when kept). */
  reasons: string[];
  /** Strongest outcome: relevant or better AND eligible or likely. */
  strong: boolean;
};

export const RELEVANT: readonly Relevance[] = ["highly_relevant", "relevant"];
export const OPEN: readonly Eligibility[] = ["eligible", "likely"];

/**
 * Identifies the rules and profile a screening was made with. A stored
 * screening with a different key is stale and the posting is screened again
 * (profile, technologies, location answers, thresholds or rules changed).
 */
export function screenKey(matcher: Matcher, profile: EligibilityProfile): string {
  const payload = JSON.stringify({
    m: RULE_VERSION,
    e: ELIGIBILITY_RULE_VERSION,
    tech: [...matcher.profile].map((t) => `${t.category}:${t.slug}:${(t.customAliases ?? []).join(",")}`).sort(),
    settings: matcher.settings,
    roles: matcher.families,
    where: profile,
  });
  return createHash("sha256").update(payload).digest("hex").slice(0, 16);
}

export function screenJob(input: NormalizedJobInput, matcher: Matcher, profile: EligibilityProfile): Screening | null {
  const parsed = normalizedJobSchema.safeParse(input);
  if (!parsed.success) return null;
  const job = prepareJob(parsed.data);
  const description = job.description ?? null;

  const match = matcher.match({ title: job.title, description });
  const elig = classifyEligibility(
    { title: job.title, location: job.location ?? null, workplace_type: job.workplaceType ?? null, description, source: job.source, raw: job.raw },
    profile,
  );

  const reasons: string[] = [];
  if (match.relevance === "irrelevant") reasons.push(`Not relevant: ${match.reasons[0] ?? "no match with your technologies"}`);
  if (elig?.verdict === "not_eligible") reasons.push(`Not open to you: ${elig.reasons[0] ?? "location or work authorization"}`);

  return {
    keep: reasons.length === 0,
    relevance: match.relevance,
    eligibility: elig?.verdict ?? null,
    reasons,
    strong: RELEVANT.includes(match.relevance) && Boolean(elig && OPEN.includes(elig.verdict)),
  };
}
