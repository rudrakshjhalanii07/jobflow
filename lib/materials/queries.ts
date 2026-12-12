import "server-only";
import { z } from "zod";
import type { ServerSupabase } from "@/lib/supabase/server";
import { firstOf } from "@/lib/jobs/queries";
import type { ExperienceEntry } from "./experience";
import { buildCorpus, type JobContext, type ProfileFacts } from "./grounding";
import type { DraftJob } from "./templates";

// Every query filters on user_id on top of RLS.

const ENTRY_COLUMNS = "id, kind, title, organization, location, start_date, end_date, is_current, summary, highlights, technologies, url, position";
const PROFILE_FACT_COLUMNS =
  "full_name, headline, location, summary, years_experience, linkedin_url, github_url, portfolio_url, salary_min, salary_currency, salary_period, residence_country, work_authorized_countries";

export async function listEntries(supabase: ServerSupabase, userId: string): Promise<ExperienceEntry[]> {
  const { data, error } = await supabase.from("experience_entries").select(ENTRY_COLUMNS).eq("user_id", userId).order("position").order("created_at");
  if (error) throw new Error(`Could not load your experience: ${error.message}`);
  return data ?? [];
}

export async function profileFacts(supabase: ServerSupabase, userId: string): Promise<ProfileFacts | null> {
  const { data, error } = await supabase.from("profiles").select(PROFILE_FACT_COLUMNS).eq("id", userId).maybeSingle();
  if (error) throw new Error(`Could not load your profile: ${error.message}`);
  return data;
}

/** The job an application is for, as drafting and grounding see it. */
export async function applicationContext(supabase: ServerSupabase, userId: string, applicationId: string) {
  if (!z.uuid().safeParse(applicationId).success) return null;
  const { data, error } = await supabase
    .from("applications")
    .select(
      "id, job_id, resume_id, employer_disclosed, job:jobs!applications_job_id_fkey(id, title, company_name), employer:companies!applications_company_id_fkey(name), agency:companies!applications_agency_owner_fk(name)",
    )
    .eq("user_id", userId)
    .eq("id", applicationId)
    .maybeSingle();
  if (error) throw new Error(`Could not load the application: ${error.message}`);
  if (!data) return null;
  const job = firstOf(data.job);
  const { data: techs, error: techError } = await supabase
    .from("job_technologies")
    .select("tech_slug, mentions, optional")
    .eq("user_id", userId)
    .eq("job_id", data.job_id)
    .order("mentions", { ascending: false });
  if (techError) throw new Error(`Could not load the job's technologies: ${techError.message}`);
  const draftJob: DraftJob = {
    title: job?.title ?? "",
    companyName: job?.company_name ?? null,
    employerName: firstOf(data.employer)?.name ?? null,
    employerDisclosed: data.employer_disclosed,
    agencyName: firstOf(data.agency)?.name ?? null,
    technologies: (techs ?? []).map((t) => t.tech_slug),
  };
  // An undisclosed client's name is never context: the posting company is then the agency.
  const context: JobContext = {
    title: draftJob.title,
    companyName: draftJob.companyName,
    employerName: draftJob.employerDisclosed ? draftJob.employerName : null,
    agencyName: draftJob.agencyName,
  };
  return { applicationId: data.id, jobId: data.job_id, resumeId: data.resume_id, job: draftJob, context };
}

export type ApplicationContext = NonNullable<Awaited<ReturnType<typeof applicationContext>>>;

/** Everything grounding needs: the library, your profile facts and (optionally) the job. */
export async function groundingInputs(supabase: ServerSupabase, userId: string, context: JobContext | null = null) {
  const [entries, profile, vouched] = await Promise.all([
    listEntries(supabase, userId),
    profileFacts(supabase, userId),
    supabase.from("application_materials").select("body").eq("user_id", userId).is("application_id", null).eq("status", "approved"),
  ]);
  if (vouched.error) throw new Error(`Could not load your answer library: ${vouched.error.message}`);
  return { entries, profile, corpus: buildCorpus(entries, profile, context, (vouched.data ?? []).map((r) => r.body)) };
}

const RESUME_COLUMNS = "id, kind, name, base_resume_id, application_id, content, file_path, file_name, file_size, file_uploaded_at, status, approved_at, grounding, created_at, updated_at";

export async function listResumes(supabase: ServerSupabase, userId: string) {
  const { data, error } = await supabase
    .from("resumes")
    .select(`${RESUME_COLUMNS}, application:applications!resumes_application_owner_fk(id, job:jobs!applications_job_id_fkey(title, company_name))`)
    .eq("user_id", userId)
    .order("kind")
    .order("updated_at", { ascending: false });
  if (error) throw new Error(`Could not load résumés: ${error.message}`);
  return data ?? [];
}
export type ResumeListItem = Awaited<ReturnType<typeof listResumes>>[number];

export async function getResume(supabase: ServerSupabase, userId: string, id: string) {
  if (!z.uuid().safeParse(id).success) return null;
  const { data, error } = await supabase
    .from("resumes")
    .select(`${RESUME_COLUMNS}, application:applications!resumes_application_owner_fk(id, job:jobs!applications_job_id_fkey(title, company_name))`)
    .eq("user_id", userId)
    .eq("id", id)
    .maybeSingle();
  if (error) throw new Error(`Could not load the résumé: ${error.message}`);
  if (!data) return null;
  // PostgREST can't embed the composite (id, user_id) self-reference, so the
  // base résumé's name is a second lookup.
  let base: { id: string; name: string } | null = null;
  if (data.base_resume_id) {
    const { data: row, error: baseError } = await supabase
      .from("resumes")
      .select("id, name")
      .eq("user_id", userId)
      .eq("id", data.base_resume_id)
      .maybeSingle();
    if (baseError) throw new Error(`Could not load the base résumé: ${baseError.message}`);
    base = row;
  }
  return { ...data, base };
}
export type ResumeDetail = NonNullable<Awaited<ReturnType<typeof getResume>>>;

const MATERIAL_COLUMNS = "id, application_id, kind, question, body, status, approved_at, origin, template_key, library_answer_id, grounding, created_at, updated_at";

export async function listMaterials(supabase: ServerSupabase, userId: string, applicationId: string) {
  const { data, error } = await supabase
    .from("application_materials")
    .select(MATERIAL_COLUMNS)
    .eq("user_id", userId)
    .eq("application_id", applicationId)
    .order("created_at");
  if (error) throw new Error(`Could not load materials: ${error.message}`);
  return data ?? [];
}

export async function listLibrary(supabase: ServerSupabase, userId: string) {
  const { data, error } = await supabase
    .from("application_materials")
    .select(MATERIAL_COLUMNS)
    .eq("user_id", userId)
    .is("application_id", null)
    .order("updated_at", { ascending: false });
  if (error) throw new Error(`Could not load the answer library: ${error.message}`);
  return data ?? [];
}
export type MaterialRow = Awaited<ReturnType<typeof listMaterials>>[number];
