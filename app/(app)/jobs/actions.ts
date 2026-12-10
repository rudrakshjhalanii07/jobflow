"use server";

import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { ELIGIBILITY, RELEVANCE, TRIAGE_STATUSES } from "@/lib/domain";
import { ingestJob } from "@/lib/ingestion/ingest";
import { canonicalizeJobUrl } from "@/lib/ingestion/normalize";

export type ManualJobState = {
  error?: string;
  fieldErrors?: Record<string, string>;
  duplicateOf?: { id: string; matchedOn: string };
  values?: Record<string, string>;
};

const FIELDS = [
  "title", "companyName", "companyWebsite", "sourceUrl", "location", "workplaceType", "employmentType",
  "experienceMin", "experienceMax", "salaryMin", "salaryMax", "salaryCurrency", "salaryPeriod",
  "publishedAt", "description",
] as const;

export async function createManualJob(_prev: ManualJobState, formData: FormData): Promise<ManualJobState> {
  const { supabase, user } = await requireUser();

  const values = Object.fromEntries(FIELDS.map((f) => [f, String(formData.get(f) ?? "")])) as Record<
    (typeof FIELDS)[number],
    string
  >;
  const url = canonicalizeJobUrl(values.sourceUrl);
  const source = !values.sourceUrl ? "manual" : url?.platform === "linkedin" ? "linkedin_url" : "manual_url";

  const outcome = await ingestJob(supabase, user.id, {
    ...values,
    source,
    metadata: { entered_via: "manual_form" },
  }, { submittedVia: "app_form" });

  switch (outcome.status) {
    case "invalid":
      return {
        error: "Some fields need attention.",
        fieldErrors: Object.fromEntries(outcome.issues.map((i) => [i.path, i.message])),
        values,
      };
    case "error":
      console.error("[jobs] manual entry failed", outcome.message);
      return { error: "Could not save the job. Try again; if it keeps failing, check the server log.", values };
    case "duplicate":
      return { duplicateOf: { id: outcome.jobId, matchedOn: outcome.matchedOn }, values };
    case "inserted":
      redirect(`/jobs/${outcome.jobId}?added=1`);
  }
}

const id = z.uuid();

async function logJobActivity(
  supabase: Awaited<ReturnType<typeof requireUser>>["supabase"],
  userId: string,
  jobId: string,
  action: string,
  details: Record<string, string | null>,
) {
  await supabase.from("activity_log").insert({
    user_id: userId,
    entity_type: "job",
    entity_id: jobId,
    job_id: jobId,
    action,
    details,
  });
}

export async function setTriageStatus(jobId: string, status: string) {
  const { supabase, user } = await requireUser();
  const parsed = z.object({ jobId: id, status: z.enum(TRIAGE_STATUSES) }).safeParse({ jobId, status });
  if (!parsed.success) return { error: "Invalid request" };

  const { error } = await supabase
    .from("jobs")
    .update({ triage_status: parsed.data.status })
    .eq("id", parsed.data.jobId)
    .eq("user_id", user.id);
  if (error) return { error: error.message };
  await logJobActivity(supabase, user.id, parsed.data.jobId, `job.${parsed.data.status}`, {});
  refresh();
  return { ok: true };
}

export async function setRelevanceOverride(jobId: string, relevance: string | null) {
  const { supabase, user } = await requireUser();
  const parsed = z
    .object({ jobId: id, relevance: z.enum(RELEVANCE).nullable() })
    .safeParse({ jobId, relevance });
  if (!parsed.success) return { error: "Invalid request" };

  const { error } = await supabase
    .from("jobs")
    .update({ relevance_override: parsed.data.relevance })
    .eq("id", parsed.data.jobId)
    .eq("user_id", user.id);
  if (error) return { error: error.message };
  await logJobActivity(supabase, user.id, parsed.data.jobId, "job.relevance_override", {
    relevance: parsed.data.relevance,
  });
  refresh();
  return { ok: true };
}

export async function setEligibilityOverride(jobId: string, eligibility: string | null) {
  const { supabase, user } = await requireUser();
  const parsed = z
    .object({ jobId: id, eligibility: z.enum(ELIGIBILITY).nullable() })
    .safeParse({ jobId, eligibility });
  if (!parsed.success) return { error: "Invalid request" };

  const { error } = await supabase
    .from("jobs")
    .update({ eligibility_override: parsed.data.eligibility })
    .eq("id", parsed.data.jobId)
    .eq("user_id", user.id);
  if (error) return { error: error.message };
  await logJobActivity(supabase, user.id, parsed.data.jobId, "job.eligibility_override", {
    eligibility: parsed.data.eligibility,
  });
  refresh();
  return { ok: true };
}

export async function saveJobNotes(jobId: string, notes: string) {
  const { supabase, user } = await requireUser();
  const parsed = z.object({ jobId: id, notes: z.string().max(20_000) }).safeParse({ jobId, notes });
  if (!parsed.success) return { error: "Notes are too long" };

  const { error } = await supabase
    .from("jobs")
    .update({ notes: parsed.data.notes.trim() || null })
    .eq("id", parsed.data.jobId)
    .eq("user_id", user.id);
  if (error) return { error: error.message };
  refresh();
  return { ok: true };
}
