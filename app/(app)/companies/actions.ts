"use server";

import { refresh } from "next/cache";
import { requireUser } from "@/lib/auth";
import { companyDetailsSchema, domainOf } from "@/lib/companies/schema";

type Result = { ok?: boolean; error?: string; fieldErrors?: Record<string, string> };

/** Your notes and facts about a company. The name stays as collected: it is how jobs and emails find it. */
export async function saveCompanyDetails(_prev: Result, formData: FormData): Promise<Result> {
  const { supabase, user } = await requireUser();
  const parsed = companyDetailsSchema.safeParse({
    companyId: formData.get("companyId"),
    website: formData.get("website"),
    industry: formData.get("industry"),
    employeeRange: formData.get("employeeRange"),
    fundingStage: formData.get("fundingStage"),
    location: formData.get("location"),
    notes: formData.get("notes"),
  });
  if (!parsed.success) return { error: "Check the highlighted fields.", fieldErrors: Object.fromEntries(parsed.error.issues.map((i) => [String(i.path[0] ?? "form"), i.message])) };
  const v = parsed.data;

  const { data: before } = await supabase
    .from("companies")
    .select("website, domain, industry, employee_range, funding_stage, location, notes")
    .eq("user_id", user.id)
    .eq("id", v.companyId)
    .maybeSingle();
  if (!before) return { error: "That company no longer exists." };

  const patch = {
    website: v.website,
    // A domain found by collection stays unless you give a website that says otherwise.
    domain: domainOf(v.website) ?? before.domain,
    industry: v.industry,
    employee_range: v.employeeRange,
    funding_stage: v.fundingStage,
    location: v.location,
    notes: v.notes,
  };
  const changed = (Object.keys(patch) as (keyof typeof patch)[]).filter((k) => (patch[k] ?? null) !== (before[k] ?? null));
  if (changed.length === 0) return { ok: true };

  const { error } = await supabase.from("companies").update(patch).eq("user_id", user.id).eq("id", v.companyId);
  if (error) return { error: `Could not save: ${error.message}` };
  const { error: logError } = await supabase
    .from("activity_log")
    .insert({ user_id: user.id, entity_type: "company", entity_id: v.companyId, action: "company.updated", details: { fields: changed } });
  if (logError) console.error("[companies] activity log failed", logError.message);
  refresh();
  return { ok: true };
}
