"use server";

import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { EMPLOYMENT_TYPES, RELOCATION, SALARY_PERIODS, TECH_CATEGORIES, WORKPLACE_TYPES } from "@/lib/domain";
import { countryName, parseCountry } from "@/lib/eligibility/geo";
import { reclassifyAllJobs } from "@/lib/eligibility/service";
import { matchSettingsSchema, roleFamilies } from "@/lib/matching/classify";
import { rematchAllJobs } from "@/lib/matching/service";

export type FormState = {
  ok?: boolean;
  error?: string;
  fieldErrors?: Record<string, string>;
  message?: string;
  /** What was submitted, returned on failure so the form can show it again (React 19 resets forms after an action). */
  values?: Record<string, string>;
};

const blank = (v: unknown) => (typeof v === "string" && v.trim() === "" ? null : v);
const text = (max: number) => z.preprocess(blank, z.string().trim().max(max).nullable());
const url = z.preprocess(blank, z.url({ protocol: /^https?$/ }).max(500).nullable());
const list = (max: number) =>
  z
    .array(z.string().trim().min(1).max(max))
    .max(30)
    .transform((a) => [...new Set(a)]);

const profileSchema = z.object({
  full_name: text(120),
  headline: text(200),
  location: text(120),
  timezone: text(64),
  years_experience: z.preprocess(blank, z.coerce.number().min(0).max(60).nullable()),
  summary: text(4000),
  linkedin_url: url,
  github_url: url,
  portfolio_url: url,
  phone: z.preprocess(blank, z.string().trim().min(3, "At least 3 characters").max(40).regex(/^[+\d][\d\s().-]*$/, "Digits, spaces, + ( ) - only").nullable()),
  contact_email: z.preprocess(blank, z.email("Enter an email address").max(320).nullable()),
  target_roles: list(80),
  employment_types: z.array(z.enum(EMPLOYMENT_TYPES)).max(10),
  workplace_types: z.array(z.enum(WORKPLACE_TYPES)).max(3),
  preferred_locations: list(80),
  salary_min: z.preprocess(blank, z.coerce.number().int().min(0).max(1_000_000_000).nullable()),
  salary_currency: z.preprocess(blank, z.string().trim().toUpperCase().length(3).nullable()),
  salary_period: z.preprocess(blank, z.enum(SALARY_PERIODS).nullable()),
});

const splitList = (v: FormDataEntryValue | null) =>
  String(v ?? "")
    .split(/[,\n]/)
    .map((s) => s.trim())
    .filter(Boolean);

export async function saveProfile(_prev: FormState, formData: FormData): Promise<FormState> {
  const { supabase, user } = await requireUser();
  const parsed = profileSchema.safeParse({
    full_name: formData.get("full_name"),
    headline: formData.get("headline"),
    location: formData.get("location"),
    timezone: formData.get("timezone"),
    years_experience: formData.get("years_experience"),
    summary: formData.get("summary"),
    linkedin_url: formData.get("linkedin_url"),
    github_url: formData.get("github_url"),
    portfolio_url: formData.get("portfolio_url"),
    phone: formData.get("phone"),
    contact_email: formData.get("contact_email"),
    target_roles: [...formData.getAll("target_roles").map(String), ...splitList(formData.get("target_roles_other"))],
    employment_types: formData.getAll("employment_types").map(String),
    workplace_types: formData.getAll("workplace_types").map(String),
    preferred_locations: splitList(formData.get("preferred_locations")),
    salary_min: formData.get("salary_min"),
    salary_currency: formData.get("salary_currency"),
    salary_period: formData.get("salary_period"),
  });
  if (!parsed.success) {
    return {
      error: "Some fields need attention.",
      fieldErrors: Object.fromEntries(parsed.error.issues.map((i) => [String(i.path[0]), i.message])),
    };
  }
  const before = await supabase.from("profiles").select("target_roles").eq("id", user.id).maybeSingle();
  const { error } = await supabase.from("profiles").update(parsed.data).eq("id", user.id);
  if (error) return { error: `Could not save: ${error.message}` };
  // Target roles decide which kinds of role are relevant: re-match every job when the families change.
  const familiesChanged =
    roleFamilies(before.data?.target_roles).join() !== roleFamilies(parsed.data.target_roles).join();
  const rematch = familiesChanged ? await rematchAllJobs(supabase, user.id) : null;
  await supabase.from("activity_log").insert({
    user_id: user.id,
    entity_type: "profile",
    entity_id: user.id,
    action: "profile.updated",
    ...(rematch ? { details: { role_families: roleFamilies(parsed.data.target_roles), rematched: rematch.matched, failed: rematch.failed } } : {}),
  });
  refresh();
  return {
    ok: true,
    message: rematch ? `Profile saved. Target roles changed: re-matched ${rematch.matched} job${rematch.matched === 1 ? "" : "s"}.` : "Profile saved",
  };
}

const stackSchema = z
  .array(
    z.object({
      slug: z.string().regex(/^[a-z0-9][a-z0-9_.+#-]*$/).max(60),
      category: z.enum(TECH_CATEGORIES),
      customLabel: z.string().trim().max(60).nullable().optional(),
      customAliases: z.array(z.string().trim().min(1).max(60)).max(20).optional(),
    }),
  )
  .max(300);

export type StackEntry = z.infer<typeof stackSchema>[number];

export async function saveTechStack(
  entries: StackEntry[],
  options: { completeOnboarding?: boolean } = {},
): Promise<FormState> {
  const { supabase, user } = await requireUser();
  const parsed = stackSchema.safeParse(entries);
  if (!parsed.success) return { error: "The technology list is invalid." };
  const stack = parsed.data;
  if (options.completeOnboarding && !stack.some((e) => e.category === "core")) {
    return { error: "Mark at least one technology as Core: matching is built around it." };
  }

  if (stack.length > 0) {
    const { error } = await supabase.from("profile_technologies").upsert(
      stack.map((e) => ({
        user_id: user.id,
        tech_slug: e.slug,
        category: e.category,
        custom_label: e.customLabel ?? null,
        custom_aliases: e.customAliases ?? [],
      })),
      { onConflict: "user_id,tech_slug" },
    );
    if (error) return { error: `Could not save your stack: ${error.message}` };
  }
  // Remove technologies the user cleared.
  let del = supabase.from("profile_technologies").delete().eq("user_id", user.id);
  if (stack.length > 0) del = del.not("tech_slug", "in", `(${stack.map((e) => `"${e.slug}"`).join(",")})`);
  const { error: delError } = await del;
  if (delError) return { error: `Could not save your stack: ${delError.message}` };

  if (options.completeOnboarding) {
    const { error } = await supabase.from("profiles").update({ onboarded_at: new Date().toISOString() }).eq("id", user.id);
    if (error) return { error: `Could not finish setup: ${error.message}` };
  }

  const { matched, failed } = await rematchAllJobs(supabase, user.id);
  await supabase.from("activity_log").insert({
    user_id: user.id,
    entity_type: "profile",
    entity_id: user.id,
    action: "profile.stack_updated",
    details: { technologies: stack.length, rematched: matched, failed },
  });

  if (options.completeOnboarding) redirect("/");
  refresh();
  return {
    ok: true,
    message: matched ? `Stack saved. Re-matched ${matched} job${matched === 1 ? "" : "s"}.` : "Stack saved.",
    ...(failed ? { error: `${failed} job(s) could not be re-matched; see the server log.` } : {}),
  };
}

export async function saveMatchSettings(_prev: FormState, formData: FormData): Promise<FormState> {
  const { supabase, user } = await requireUser();
  const parsed = matchSettingsSchema.safeParse({
    highlyRelevantMinCore: Number(formData.get("highlyRelevantMinCore")),
    relevantMinCore: Number(formData.get("relevantMinCore")),
    relevantMinSecondary: Number(formData.get("relevantMinSecondary")),
    minDescriptionLength: Number(formData.get("minDescriptionLength")),
    excludedPolicy: formData.get("excludedPolicy"),
    countOptionalMatches: formData.get("countOptionalMatches") === "on",
  });
  if (!parsed.success) {
    return {
      error: "Some values are out of range.",
      fieldErrors: Object.fromEntries(parsed.error.issues.map((i) => [String(i.path[0]), i.message])),
    };
  }
  if (parsed.data.relevantMinCore > parsed.data.highlyRelevantMinCore) {
    return { error: "“Relevant” can't need more core matches than “Highly relevant”.", fieldErrors: { relevantMinCore: "Too high" } };
  }
  const { error } = await supabase.from("profiles").update({ match_settings: parsed.data }).eq("id", user.id);
  if (error) return { error: `Could not save: ${error.message}` };
  const { matched } = await rematchAllJobs(supabase, user.id);
  refresh();
  return { ok: true, message: `Thresholds saved. Re-matched ${matched} job${matched === 1 ? "" : "s"}.` };
}

const ELIGIBILITY_FIELDS = [
  "residence_country",
  "work_authorized_countries",
  "needs_sponsorship_elsewhere",
  "relocation",
  "accepts_contractor",
  "home_city",
] as const;

const eligibilitySchema = z.object({
  residence_country: z.preprocess(blank, z.string().regex(/^[A-Z]{2}$/).nullable()),
  work_authorized_countries: z.array(z.string().regex(/^[A-Z]{2}$/)).min(1, "Add at least one country").max(30),
  needs_sponsorship_elsewhere: z.enum(["yes", "no"], { message: "Choose one" }).transform((v) => v === "yes"),
  relocation: z.enum(RELOCATION, { message: "Choose one" }),
  accepts_contractor: z.enum(["yes", "no"], { message: "Choose one" }).transform((v) => v === "yes"),
  home_city: z.preprocess(blank, z.string().trim().max(80, "At most 80 characters").nullable()),
});

/**
 * Save where the owner lives, may work and would move, then re-check every
 * job against it. Only eligibility is recomputed; relevance is untouched.
 */
export async function saveEligibility(_prev: FormState, formData: FormData): Promise<FormState> {
  const { supabase, user } = await requireUser();

  const values = Object.fromEntries(
    ELIGIBILITY_FIELDS.map((k) => [k, String(formData.get(k) ?? "")]),
  );
  const typed = splitList(formData.get("work_authorized_countries"));
  const unknown = typed.filter((t) => !parseCountry(t));
  if (unknown.length) {
    return {
      values,
      error: "Some fields need attention.",
      fieldErrors: { work_authorized_countries: `Not a country JobFlow knows: ${unknown.join(", ")}` },
    };
  }
  const parsed = eligibilitySchema.safeParse({
    residence_country: formData.get("residence_country"),
    work_authorized_countries: [...new Set(typed.map((t) => parseCountry(t)!))],
    needs_sponsorship_elsewhere: formData.get("needs_sponsorship_elsewhere") ?? undefined,
    relocation: formData.get("relocation") ?? undefined,
    accepts_contractor: formData.get("accepts_contractor") ?? undefined,
    home_city: formData.get("home_city"),
  });
  if (!parsed.success) {
    return {
      values,
      error: "Some fields need attention.",
      fieldErrors: Object.fromEntries(parsed.error.issues.map((i) => [String(i.path[0]), i.message])),
    };
  }

  const { error } = await supabase.from("profiles").update(parsed.data).eq("id", user.id);
  if (error) return { values, error: `Could not save: ${error.message}` };

  const report = await reclassifyAllJobs(supabase, user.id);
  await supabase.from("activity_log").insert({
    user_id: user.id,
    entity_type: "profile",
    entity_id: user.id,
    action: "profile.eligibility_updated",
    details: {
      countries: parsed.data.work_authorized_countries,
      accepts_contractor: parsed.data.accepts_contractor,
      checked: report.processed,
      changed: report.changed,
      failed: report.failed,
    },
  });
  refresh();

  const v = report.verdicts;
  const where = parsed.data.work_authorized_countries.map(countryName).join(", ");
  return {
    ok: true,
    message: report.processed
      ? `Saved (${where}). Checked ${report.processed} job${report.processed === 1 ? "" : "s"}: ${v.eligible} open, ${v.likely} likely, ${v.unclear} unclear, ${v.not_eligible} not open.`
      : `Saved (${where}). New jobs are checked as they arrive.`,
    ...(report.failed ? { error: `${report.failed} job(s) could not be checked; see the server log.` } : {}),
  };
}
