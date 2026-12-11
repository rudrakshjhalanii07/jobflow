import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { isOneOf, TECH_CATEGORIES } from "@/lib/domain";
import type { Database } from "@/lib/supabase/database.types";
import { RULE_VERSION, type TechDefinition } from "./dictionary";
import { detectTechnologies } from "./extract";
import { buildDictionary, classify, parseMatchSettings, roleFamilies, type MatchResult, type MatchSettings, type ProfileTech, type RoleFamily } from "./classify";

type Db = SupabaseClient<Database>;

export type Matcher = {
  profile: ProfileTech[];
  settings: MatchSettings;
  /** Role families from the owner's target roles (engineering, product). */
  families: RoleFamily[];
  dictionary: TechDefinition[];
  match(job: { title: string; description: string | null }): MatchResult;
};

export async function loadMatcher(supabase: Db, userId: string): Promise<Matcher> {
  const [{ data: techs, error: techError }, { data: profileRow, error: profileError }] = await Promise.all([
    supabase.from("profile_technologies").select("tech_slug, category, custom_label, custom_aliases").eq("user_id", userId),
    supabase.from("profiles").select("match_settings, target_roles").eq("id", userId).maybeSingle(),
  ]);
  if (techError) throw new Error(`Could not load technology profile: ${techError.message}`);
  if (profileError) throw new Error(`Could not load match settings: ${profileError.message}`);

  const profile: ProfileTech[] = (techs ?? [])
    .filter((t) => isOneOf(TECH_CATEGORIES, t.category))
    .map((t) => ({
      slug: t.tech_slug,
      category: t.category as ProfileTech["category"],
      customLabel: t.custom_label,
      customAliases: t.custom_aliases,
    }));
  const settings = parseMatchSettings(profileRow?.match_settings);
  const families = roleFamilies(profileRow?.target_roles);
  const dictionary = buildDictionary(profile);
  return {
    profile,
    settings,
    families,
    dictionary,
    match: (job) => classify(job, detectTechnologies(job, dictionary), profile, settings, families),
  };
}

/** Run the matcher on one job and persist technologies, match and relevance. */
export async function matchAndStore(
  supabase: Db,
  userId: string,
  job: { id: string; title: string; description: string | null },
  matcher: Matcher,
): Promise<MatchResult> {
  const result = matcher.match(job);

  const del = await supabase.from("job_technologies").delete().eq("job_id", job.id);
  if (del.error) throw new Error(`Could not clear job technologies: ${del.error.message}`);
  if (result.technologies.length > 0) {
    const ins = await supabase.from("job_technologies").insert(
      result.technologies.map((t) => ({
        job_id: job.id,
        user_id: userId,
        tech_slug: t.slug,
        mentions: t.mentions,
        in_title: t.inTitle,
        optional: t.optional,
      })),
    );
    if (ins.error) throw new Error(`Could not store job technologies: ${ins.error.message}`);
  }

  const up = await supabase.from("job_matches").upsert({
    job_id: job.id,
    user_id: userId,
    relevance: result.relevance,
    matched_core: result.matchedCore,
    matched_secondary: result.matchedSecondary,
    matched_learning: result.matchedLearning,
    excluded_hits: result.excludedHits,
    missing: result.missing,
    reasons: result.reasons,
    rule_version: RULE_VERSION,
    computed_at: new Date().toISOString(),
  });
  if (up.error) throw new Error(`Could not store match: ${up.error.message}`);

  const rel = await supabase.from("jobs").update({ relevance: result.relevance }).eq("id", job.id);
  if (rel.error) throw new Error(`Could not update relevance: ${rel.error.message}`);
  return result;
}

/** Recompute every job after the profile or thresholds change. */
export async function rematchAllJobs(supabase: Db, userId: string): Promise<{ matched: number; failed: number }> {
  const matcher = await loadMatcher(supabase, userId);
  const PAGE = 200;
  let matched = 0;
  let failed = 0;
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabase
      .from("jobs")
      .select("id, title, description")
      .eq("user_id", userId)
      .order("created_at", { ascending: true })
      .range(from, from + PAGE - 1);
    if (error) throw new Error(`Could not load jobs: ${error.message}`);
    for (const job of data ?? []) {
      try {
        await matchAndStore(supabase, userId, job, matcher);
        matched++;
      } catch (e) {
        failed++;
        console.error("[matching] job", job.id, e instanceof Error ? e.message : e);
      }
    }
    if (!data || data.length < PAGE) break;
  }
  return { matched, failed };
}
