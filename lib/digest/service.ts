import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/database.types";
import { followUpBucket, todayAsDay } from "@/lib/applications/schema";
import { isConfigured } from "@/lib/eligibility/classify";
import { toEligibilityProfile } from "@/lib/eligibility/service";
import { discoverGate } from "@/lib/jobs/filters";
import { firstOf } from "@/lib/jobs/queries";
import { daysUntil } from "@/lib/interviews/schema";
import type { DigestData, DigestFollowUp } from "./build";

// Gathers the daily digest for the owner (admin client: every query passes the
// owner's id). Reads only.

type Db = SupabaseClient<Database>;

const MAX_JOBS = 15;
const DECISIONS: Record<string, string> = { applied: "Applied", assessment: "Assessment", interview: "Interview", offer: "Offer", rejected: "Rejected" };

export async function digestData(db: Db, owner: string, options: { since: Date; now: Date; appUrl: string }): Promise<DigestData> {
  const { since, now } = options;
  const { data: profile, error } = await db.from("profiles").select("*").eq("id", owner).maybeSingle();
  if (error || !profile) throw new Error(`Owner profile not found: ${error?.message ?? "no row"}`);
  const tz = profile.timezone;

  const gate = discoverGate({}, isConfigured(toEligibilityProfile(profile)));
  let jobsQuery = db
    .from("jobs")
    .select("id, title, company_name, location, effective_relevance", { count: "exact" })
    .eq("user_id", owner)
    .neq("triage_status", "ignored")
    .is("closed_at", null)
    .gt("created_at", since.toISOString());
  if (gate) jobsQuery = jobsQuery.or(gate);
  const twoDays = new Date(now.getTime() + 2 * 86_400_000).toISOString();
  const today = todayAsDay(tz, now).slice(0, 10);

  const reminderColumns =
    "id, kind, title, due_at, application:applications!follow_up_reminders_application_owner_fk(id, job:jobs!applications_job_id_fkey(title, company_name)), outreach:outreach!follow_up_reminders_outreach_id_fkey(id, subject, contact:contacts!outreach_contact_id_fkey(name))";
  const [jobs, reminders, interviews, pendingMail, unlinkedMail, offers, linkRuns] = await Promise.all([
    jobsQuery.order("effective_relevance", { ascending: true }).order("created_at", { ascending: false }).limit(MAX_JOBS),
    db
      .from("follow_up_reminders")
      .select(reminderColumns)
      .eq("user_id", owner)
      .in("status", ["pending", "notified"])
      .in("kind", ["application_follow_up", "outreach_follow_up"])
      .lte("due_at", new Date(now.getTime() + 86_400_000).toISOString())
      .order("due_at")
      .limit(50),
    db.from("follow_up_reminders").select(reminderColumns).eq("user_id", owner).eq("kind", "interview").in("status", ["pending", "notified"]).gte("due_at", now.toISOString()).lte("due_at", twoDays).order("due_at"),
    db.from("mail_messages").select("id, subject, from_name, from_email, suggested_status_key").eq("user_id", owner).eq("suggestion_state", "pending").order("received_at", { ascending: false }).limit(20),
    db
      .from("mail_messages")
      .select("id, subject, from_name, from_email, match")
      .eq("user_id", owner)
      .is("application_id", null)
      .is("outreach_id", null)
      .gte("received_at", new Date(now.getTime() - 30 * 86_400_000).toISOString())
      .order("received_at", { ascending: false })
      .limit(50),
    db
      .from("offers")
      .select("application_id, decision_deadline, application:applications!offers_application_owner_fk(employer_disclosed, job:jobs!applications_job_id_fkey(company_name), employer:companies!applications_company_id_fkey(name))")
      .eq("user_id", owner)
      .in("status", ["pending", "negotiating"])
      .not("decision_deadline", "is", null),
    db.from("activity_log").select("details").eq("user_id", owner).eq("action", "link_check.run").gt("created_at", since.toISOString()),
  ]);
  for (const r of [jobs, reminders, interviews, pendingMail, unlinkedMail, offers, linkRuns]) if (r.error) throw new Error(r.error.message);

  const reminder = (r: NonNullable<typeof reminders.data>[number]): DigestFollowUp => {
    const app = firstOf(r.application);
    const job = firstOf(app?.job);
    const outreach = firstOf(r.outreach);
    const context = job ? `${job.title} at ${job.company_name}` : outreach ? (outreach.subject ?? `message to ${firstOf(outreach.contact)?.name ?? "a contact"}`) : "";
    return {
      id: r.id,
      kind: r.kind,
      title: r.title,
      dueAt: r.due_at,
      overdue: followUpBucket(r.due_at, now, tz) === "overdue",
      context,
      href: app ? `/applications/${app.id}${r.kind === "interview" ? "#prep" : ""}` : outreach ? `/outreach/${outreach.id}` : "/follow-ups",
    };
  };
  // Due today or earlier, in your time zone.
  const due = (reminders.data ?? []).filter((r) => followUpBucket(r.due_at, now, tz) !== "upcoming").map(reminder);

  const mail = [
    ...(pendingMail.data ?? []).map((m) => ({ id: m.id, subject: m.subject, from: m.from_name ?? m.from_email, decision: `suggests ${DECISIONS[m.suggested_status_key ?? ""] ?? "a move"}` })),
    ...(unlinkedMail.data ?? [])
      .filter((m) => ((m.match as { candidates?: unknown[] } | null)?.candidates ?? []).length > 0)
      .map((m) => ({ id: m.id, subject: m.subject, from: m.from_name ?? m.from_email, decision: "which application is it about?" })),
  ];

  const offerItems = (offers.data ?? [])
    .map((o) => {
      const app = firstOf(o.application);
      const employer = app?.employer_disclosed === false ? "Client not disclosed" : (firstOf(app?.employer)?.name ?? firstOf(app?.job)?.company_name ?? "Offer");
      return { applicationId: o.application_id, employer, deadline: o.decision_deadline as string, days: daysUntil(o.decision_deadline as string, today) };
    })
    .filter((o) => o.days <= 3);

  const runs = (linkRuns.data ?? []).map((r) => r.details as { close?: number; reopen?: number; flag?: number });
  const linkCheck = runs.length
    ? { closed: runs.reduce((n, r) => n + (r.close ?? 0), 0), reopened: runs.reduce((n, r) => n + (r.reopen ?? 0), 0), flagged: runs.reduce((n, r) => n + (r.flag ?? 0), 0) }
    : null;

  return {
    since: since.toISOString(),
    appUrl: options.appUrl,
    timeZone: tz,
    jobs: {
      total: jobs.count ?? 0,
      items: (jobs.data ?? []).map((j) => ({ id: j.id, title: j.title, company: j.company_name, location: j.location, relevance: j.effective_relevance })),
    },
    followUps: due,
    interviews: (interviews.data ?? []).map(reminder),
    mail,
    offers: offerItems,
    linkCheck,
  };
}
