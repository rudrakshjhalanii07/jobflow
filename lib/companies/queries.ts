import "server-only";
import { z } from "zod";
import type { ServerSupabase } from "@/lib/supabase/server";
import { embeddedCount, type CompanyListRow } from "./schema";

// Companies as the pages read them. Every query filters on user_id on top of RLS.

/** Every company with what is attached to it. A personal directory stays in the low thousands. */
export async function listCompanies(supabase: ServerSupabase, userId: string): Promise<CompanyListRow[]> {
  const { data, error } = await supabase
    .from("companies")
    .select(
      "id, name, updated_at, jobs:jobs!jobs_company_id_fkey(count), open:jobs!jobs_company_id_fkey(count), applications:applications!applications_company_id_fkey(count), agency:applications!applications_agency_owner_fk(count), contacts:contacts!contacts_company_id_fkey(count), outreach:outreach!outreach_company_id_fkey(count)",
    )
    .eq("user_id", userId)
    .is("open.closed_at", null)
    .neq("open.triage_status", "ignored")
    .order("name")
    .limit(5000);
  if (error) throw new Error(`Could not load companies: ${error.message}`);
  return (data ?? []).map((c) => ({
    id: c.id,
    name: c.name,
    updated_at: c.updated_at,
    counts: {
      jobs: embeddedCount(c.jobs),
      openJobs: embeddedCount(c.open),
      applications: embeddedCount(c.applications),
      asAgency: embeddedCount(c.agency),
      contacts: embeddedCount(c.contacts),
      outreach: embeddedCount(c.outreach),
    },
  }));
}

const APP_COLUMNS =
  "id, applied_at, updated_at, employer_disclosed, status:application_statuses(label, is_closed), job:jobs!applications_job_id_fkey(id, title, company_name)";

export async function getCompany(supabase: ServerSupabase, userId: string, id: string) {
  if (!z.uuid().safeParse(id).success) return null;
  const { data, error } = await supabase
    .from("companies")
    .select("id, name, website, domain, industry, employee_range, funding_stage, location, notes, created_at, updated_at")
    .eq("user_id", userId)
    .eq("id", id)
    .maybeSingle();
  if (error) throw new Error(`Could not load the company: ${error.message}`);
  if (!data) return null;

  const [jobs, asEmployer, asAgency, contacts, outreach] = await Promise.all([
    supabase
      .from("jobs")
      .select("id, title, location, workplace_type, source, relevance, relevance_override, closed_at, triage_status, created_at")
      .eq("user_id", userId)
      .eq("company_id", id)
      .order("closed_at", { ascending: false, nullsFirst: true })
      .order("created_at", { ascending: false })
      .limit(200),
    supabase.from("applications").select(APP_COLUMNS).eq("user_id", userId).eq("company_id", id).order("updated_at", { ascending: false }),
    supabase
      .from("applications")
      .select(`${APP_COLUMNS}, employer:companies!applications_company_id_fkey(id, name)`)
      .eq("user_id", userId)
      .eq("agency_company_id", id)
      .order("updated_at", { ascending: false }),
    supabase
      .from("contacts")
      .select("id, name, designation, role, email, verification_status")
      .eq("user_id", userId)
      .eq("company_id", id)
      .order("name"),
    supabase
      .from("outreach")
      .select("id, kind, subject, status, updated_at, contact:contacts!outreach_contact_id_fkey(name)")
      .eq("user_id", userId)
      .eq("company_id", id)
      .order("updated_at", { ascending: false }),
  ]);
  for (const r of [jobs, asEmployer, asAgency, contacts, outreach]) if (r.error) throw new Error(r.error.message);

  // Emails: those matched to this company's applications or to its people.
  const appIds = [...(asEmployer.data ?? []), ...(asAgency.data ?? [])].map((a) => a.id);
  const contactIds = (contacts.data ?? []).map((c) => c.id);
  const filters = [appIds.length && `application_id.in.(${appIds.join(",")})`, contactIds.length && `contact_id.in.(${contactIds.join(",")})`].filter(Boolean);
  let mail: { id: string; subject: string; from_email: string; from_name: string | null; received_at: string; kind: string; application_id: string | null }[] = [];
  if (filters.length) {
    const r = await supabase
      .from("mail_messages")
      .select("id, subject, from_email, from_name, received_at, kind, application_id")
      .eq("user_id", userId)
      .or(filters.join(","))
      .order("received_at", { ascending: false })
      .limit(100);
    if (r.error) throw new Error(r.error.message);
    mail = r.data ?? [];
  }

  return {
    ...data,
    jobs: jobs.data ?? [],
    applications: asEmployer.data ?? [],
    agencyApplications: asAgency.data ?? [],
    contacts: contacts.data ?? [],
    outreach: outreach.data ?? [],
    mail,
  };
}
export type CompanyDetail = NonNullable<Awaited<ReturnType<typeof getCompany>>>;
