import "server-only";
import { z } from "zod";
import type { ServerSupabase } from "@/lib/supabase/server";

// Interviews, prep sheets, offers and the analytics inputs. Every query
// filters on user_id on top of RLS.

export async function getPrep(supabase: ServerSupabase, userId: string, applicationId: string) {
  const { data, error } = await supabase
    .from("interview_prep")
    .select("research, questions_to_ask, notes, updated_at")
    .eq("user_id", userId)
    .eq("application_id", applicationId)
    .maybeSingle();
  if (error) throw new Error(`Could not load the prep sheet: ${error.message}`);
  return data;
}

/** The posting's technologies, your stack and the contacts at the employer or agency: what the prep sheet shows beside your notes. */
export async function prepInputs(supabase: ServerSupabase, userId: string, app: { job_id: string; company_id: string | null; agency_company_id: string | null }) {
  const companyIds = [app.company_id, app.agency_company_id].filter((x): x is string => Boolean(x));
  const [techs, stack, contacts, answers] = await Promise.all([
    supabase.from("job_technologies").select("tech_slug, optional, mentions").eq("user_id", userId).eq("job_id", app.job_id).order("mentions", { ascending: false }),
    supabase.from("profile_technologies").select("tech_slug, category, custom_label").eq("user_id", userId),
    companyIds.length
      ? supabase.from("contacts").select("id, name, designation, company_id").eq("user_id", userId).in("company_id", companyIds).order("name")
      : Promise.resolve({ data: [] as { id: string; name: string; designation: string | null; company_id: string | null }[], error: null }),
    supabase.from("application_materials").select("id, question, body").eq("user_id", userId).is("application_id", null).eq("kind", "answer").eq("status", "approved").order("updated_at", { ascending: false }).limit(50),
  ]);
  for (const r of [techs, stack, contacts, answers]) if (r.error) throw new Error(r.error.message);
  return {
    jobTechs: (techs.data ?? []).map((t) => ({ slug: t.tech_slug, optional: t.optional })),
    stack: new Map((stack.data ?? []).map((s) => [s.tech_slug, s.category as "core" | "secondary" | "learning" | "excluded"])),
    labels: new Map((stack.data ?? []).filter((s) => s.custom_label).map((s) => [s.tech_slug, s.custom_label as string])),
    contacts: contacts.data ?? [],
    answers: answers.data ?? [],
  };
}

const OFFER_COLUMNS =
  "id, application_id, currency, base_amount, base_period, bonus_amount, signing_bonus, equity_summary, equity_annual_value, benefits, workplace_type, location, employment_type, start_date, decision_deadline, received_on, status, notes, updated_at";

export async function getOffer(supabase: ServerSupabase, userId: string, applicationId: string) {
  const { data, error } = await supabase.from("offers").select(OFFER_COLUMNS).eq("user_id", userId).eq("application_id", applicationId).maybeSingle();
  if (error) throw new Error(`Could not load the offer: ${error.message}`);
  return data;
}

export async function listOffers(supabase: ServerSupabase, userId: string) {
  const { data, error } = await supabase
    .from("offers")
    .select(
      `${OFFER_COLUMNS}, application:applications!offers_application_owner_fk(id, employer_disclosed, job:jobs!applications_job_id_fkey(title, company_name), employer:companies!applications_company_id_fkey(name), agency:companies!applications_agency_owner_fk(name))`,
    )
    .eq("user_id", userId)
    .order("received_on", { ascending: false });
  if (error) throw new Error(`Could not load offers: ${error.message}`);
  return data ?? [];
}
export type OfferRow = Awaited<ReturnType<typeof listOffers>>[number];

/** Every interview date, with its application, newest-first for the past and soonest-first for what's ahead (split by the page). */
export async function listInterviews(supabase: ServerSupabase, userId: string) {
  const { data, error } = await supabase
    .from("follow_up_reminders")
    .select(
      "id, title, due_at, status, note, application:applications!follow_up_reminders_application_owner_fk(id, status:application_statuses(label, is_closed), job:jobs!applications_job_id_fkey(title, company_name))",
    )
    .eq("user_id", userId)
    .eq("kind", "interview")
    .order("due_at", { ascending: true })
    .limit(1000);
  if (error) throw new Error(`Could not load interviews: ${error.message}`);
  const rows = data ?? [];
  const appIds = [...new Set(rows.map((r) => (Array.isArray(r.application) ? r.application[0] : r.application)?.id).filter((x): x is string => Boolean(x)))];
  let prepped = new Set<string>();
  if (appIds.length) {
    const p = await supabase.from("interview_prep").select("application_id, research, questions_to_ask, notes").eq("user_id", userId).in("application_id", appIds);
    if (p.error) throw new Error(p.error.message);
    prepped = new Set((p.data ?? []).filter((x) => x.research || x.questions_to_ask || x.notes).map((x) => x.application_id));
  }
  return { rows, prepped };
}

/** What analytics reads: every application, its status history and the statuses. */
export async function analyticsInputs(supabase: ServerSupabase, userId: string) {
  const [statuses, apps, history, offers] = await Promise.all([
    supabase.from("application_statuses").select("id, label, position, system_key, is_closed").eq("user_id", userId),
    supabase
      .from("applications")
      .select("id, created_at, applied_at, status_id, channel, agency_company_id, job:jobs!applications_job_id_fkey(source)")
      .eq("user_id", userId)
      .limit(10_000),
    supabase
      .from("activity_log")
      .select("application_id, created_at, to_status_id:details->>to_status_id")
      .eq("user_id", userId)
      .in("action", ["application.created", "application.status_changed"])
      .not("application_id", "is", null)
      .order("created_at", { ascending: true })
      .limit(50_000),
    supabase.from("offers").select("status").eq("user_id", userId),
  ]);
  for (const r of [statuses, apps, history, offers]) if (r.error) throw new Error(r.error.message);
  const firstOfJob = (j: unknown) => (Array.isArray(j) ? j[0] : j) as { source: string } | null;
  return {
    statuses: statuses.data ?? [],
    apps: (apps.data ?? []).map((a) => ({
      id: a.id,
      created_at: a.created_at,
      applied_at: a.applied_at,
      status_id: a.status_id,
      channel: a.channel,
      agency: Boolean(a.agency_company_id),
      source: firstOfJob(a.job)?.source ?? null,
    })),
    transitions: (history.data ?? []).map((h) => ({
      application_id: h.application_id as string,
      created_at: h.created_at,
      to_status_id: z.uuid().safeParse(h.to_status_id).success ? (h.to_status_id as string) : null,
    })),
    offers: offers.data ?? [],
  };
}
