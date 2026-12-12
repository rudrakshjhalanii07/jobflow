import "server-only";
import { z } from "zod";
import type { ServerSupabase } from "@/lib/supabase/server";

// Contacts, outreach, emails and submission snapshots, as the pages read
// them. Every query filters on user_id on top of RLS.

const uuid = (v: string) => z.uuid().safeParse(v).success;

const CONTACT_COLUMNS = "id, name, designation, role, email, email_source, linkedin_url, source, verification_status, notes, company_id, created_at, updated_at, company:companies!contacts_company_id_fkey(id, name)";

export async function listContacts(supabase: ServerSupabase, userId: string, q?: string) {
  let query = supabase.from("contacts").select(CONTACT_COLUMNS).eq("user_id", userId).order("updated_at", { ascending: false }).limit(500);
  const term = q?.trim().replace(/[%_,()]/g, " ").slice(0, 80);
  if (term) query = query.or(`name.ilike.%${term}%,email.ilike.%${term}%,designation.ilike.%${term}%`);
  const { data, error } = await query;
  if (error) throw new Error(`Could not load contacts: ${error.message}`);
  return data ?? [];
}
export type ContactRow = Awaited<ReturnType<typeof listContacts>>[number];

export async function getContact(supabase: ServerSupabase, userId: string, id: string) {
  if (!uuid(id)) return null;
  const { data, error } = await supabase.from("contacts").select(CONTACT_COLUMNS).eq("user_id", userId).eq("id", id).maybeSingle();
  if (error) throw new Error(`Could not load the contact: ${error.message}`);
  if (!data) return null;
  const [outreach, mail, apps] = await Promise.all([
    supabase.from("outreach").select(OUTREACH_COLUMNS).eq("user_id", userId).eq("contact_id", id).order("updated_at", { ascending: false }),
    supabase.from("mail_messages").select(MAIL_COLUMNS).eq("user_id", userId).eq("contact_id", id).order("received_at", { ascending: false }).limit(50),
    supabase
      .from("applications")
      .select("id, job:jobs!applications_job_id_fkey(title, company_name), status:application_statuses(label)")
      .eq("user_id", userId)
      .eq("recruiter_contact_id", id),
  ]);
  for (const r of [outreach, mail, apps]) if (r.error) throw new Error(r.error.message);
  return { ...data, outreach: outreach.data ?? [], mail: mail.data ?? [], applications: apps.data ?? [] };
}
export type ContactDetail = NonNullable<Awaited<ReturnType<typeof getContact>>>;

const OUTREACH_COLUMNS =
  "id, kind, channel, status, subject, body, to_email, gmail_thread_id, gmail_draft_id, draft_requested_at, gmail_draft_created_at, approved_at, sent_at, replied_at, grounding, created_at, updated_at, application_id, contact_id, contact:contacts!outreach_contact_id_fkey(id, name, email, linkedin_url), application:applications!outreach_application_id_fkey(id, job:jobs!applications_job_id_fkey(title, company_name))";

export async function listOutreach(supabase: ServerSupabase, userId: string, filter: { applicationId?: string; status?: string } = {}) {
  let query = supabase.from("outreach").select(OUTREACH_COLUMNS).eq("user_id", userId).order("updated_at", { ascending: false }).limit(500);
  if (filter.applicationId) query = query.eq("application_id", filter.applicationId);
  if (filter.status) query = query.eq("status", filter.status);
  const { data, error } = await query;
  if (error) throw new Error(`Could not load outreach: ${error.message}`);
  return data ?? [];
}
export type OutreachRow = Awaited<ReturnType<typeof listOutreach>>[number];

export async function getOutreach(supabase: ServerSupabase, userId: string, id: string) {
  if (!uuid(id)) return null;
  const { data, error } = await supabase.from("outreach").select(OUTREACH_COLUMNS).eq("user_id", userId).eq("id", id).maybeSingle();
  if (error) throw new Error(`Could not load the outreach: ${error.message}`);
  if (!data) return null;
  const [mail, history] = await Promise.all([
    supabase.from("mail_messages").select(MAIL_COLUMNS).eq("user_id", userId).eq("outreach_id", id).order("received_at", { ascending: false }),
    supabase.from("activity_log").select("id, action, details, created_at").eq("user_id", userId).eq("entity_type", "outreach").eq("entity_id", id).order("created_at", { ascending: false }).limit(100),
  ]);
  if (mail.error || history.error) throw new Error((mail.error ?? history.error)!.message);
  return { ...data, mail: mail.data ?? [], history: history.data ?? [] };
}
export type OutreachDetail = NonNullable<Awaited<ReturnType<typeof getOutreach>>>;

const MAIL_COLUMNS =
  "id, gmail_thread_id, from_email, from_name, subject, snippet, received_at, kind, application_id, outreach_id, contact_id, match, suggested_status_key, suggestion_state, decided_at";

export async function listMail(
  supabase: ServerSupabase,
  userId: string,
  filter: { applicationId?: string; pendingOnly?: boolean; limit?: number } = {},
) {
  let query = supabase
    .from("mail_messages")
    .select(`${MAIL_COLUMNS}, application:applications!mail_messages_application_owner_fk(id, job:jobs!applications_job_id_fkey(title, company_name), status:application_statuses(label, system_key, is_closed))`)
    .eq("user_id", userId)
    .order("received_at", { ascending: false })
    .limit(filter.limit ?? 200);
  if (filter.applicationId) query = query.eq("application_id", filter.applicationId);
  if (filter.pendingOnly) query = query.eq("suggestion_state", "pending");
  const { data, error } = await query;
  if (error) throw new Error(`Could not load emails: ${error.message}`);
  return data ?? [];
}
export type MailRow = Awaited<ReturnType<typeof listMail>>[number];

export async function pendingMailCount(supabase: ServerSupabase, userId: string): Promise<number> {
  const { count, error } = await supabase.from("mail_messages").select("id", { count: "exact", head: true }).eq("user_id", userId).eq("suggestion_state", "pending");
  if (error) throw new Error(error.message);
  return count ?? 0;
}

export async function listSubmissions(supabase: ServerSupabase, userId: string, applicationId: string) {
  const { data, error } = await supabase
    .from("application_submissions")
    .select("id, trigger, page_url, ats, fields, left_for_you, captured_at, screenshot_path, resume_id")
    .eq("user_id", userId)
    .eq("application_id", applicationId)
    .order("captured_at", { ascending: false });
  if (error) throw new Error(`Could not load submission snapshots: ${error.message}`);
  return data ?? [];
}
export type SubmissionRow = Awaited<ReturnType<typeof listSubmissions>>[number];

/** Open applications, for "which application is this email about?" and new outreach. */
export async function applicationChoices(supabase: ServerSupabase, userId: string) {
  const { data, error } = await supabase
    .from("applications")
    .select("id, job:jobs!applications_job_id_fkey(title, company_name), status:application_statuses!inner(label, is_closed)")
    .eq("user_id", userId)
    .order("updated_at", { ascending: false })
    .limit(300);
  if (error) throw new Error(error.message);
  return data ?? [];
}
