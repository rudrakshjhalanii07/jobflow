"use server";

import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { getProfile, requireUser } from "@/lib/auth";
import {
  applicationDateSchema,
  applicationDetailsSchema,
  applicationPeopleSchema,
  appliedAtOnStatusChange,
  createApplicationSchema,
  followUpPlanForMove,
  followUpSettingsSchema,
  labelTaken,
  parseFollowUpSettings,
  startStatus,
  newStatusSchema,
  sameDay,
  placeNewStatus,
  reorderStatuses,
  statusLabelSchema,
} from "@/lib/applications/schema";
import { alreadyApplied, duplicateReport, lightJobs, warningDetails, withApplications, type DuplicateRow } from "@/lib/applications/duplicate-check";
import { normalizeCompanyName } from "@/lib/ingestion/normalize";
import { pickResume, type PickableResume, type ResumePick } from "@/lib/materials/resume-pick";
import { outreachDaysSchema } from "@/lib/outreach/schema";
import type { Json } from "@/lib/supabase/database.types";

// Ownership: every query below filters on user_id = the verified user, on top
// of RLS. Status changes are written to activity_log by a database trigger
// (applications_log_status), so no code path can change a status unlogged.

type Session = Awaited<ReturnType<typeof requireUser>>;
type Result = { ok?: boolean; error?: string; fieldErrors?: Record<string, string> };

const UNIQUE_VIOLATION = "23505";
const FOREIGN_KEY_VIOLATION = "23503";
const id = z.uuid();

function fieldErrors(error: z.ZodError): Record<string, string> {
  return Object.fromEntries(error.issues.map((i) => [String(i.path[0] ?? "form"), i.message]));
}

async function log(
  { supabase, user }: Session,
  entry: { applicationId: string | null; jobId: string | null; action: string; details?: Record<string, Json> },
) {
  const { error } = await supabase.from("activity_log").insert({
    user_id: user.id,
    entity_type: "application",
    entity_id: entry.applicationId,
    application_id: entry.applicationId,
    job_id: entry.jobId,
    action: entry.action,
    details: entry.details ?? {},
  });
  if (error) console.error("[applications] activity log failed", entry.action, error.message);
}

/** Your base résumés, in the shape the picker reads. */
async function pickableResumes({ supabase, user }: Session): Promise<PickableResume[]> {
  const { data, error } = await supabase
    .from("resumes")
    .select("id, name, kind, status, content, updated_at")
    .eq("user_id", user.id)
    .eq("kind", "base");
  if (error) {
    console.error("[applications] could not load résumés to suggest one", error.message);
    return [];
  }
  return (data ?? []).map((r) => {
    const content = r.content as { headline?: unknown } | null;
    return { id: r.id, name: r.name, kind: r.kind, status: r.status, headline: typeof content?.headline === "string" ? content.headline : null, updatedAt: r.updated_at };
  });
}

/** Records which résumé a new application was given, and why. */
async function logResumePick(session: Session, applicationId: string, jobId: string, pick: ResumePick) {
  await log(session, {
    applicationId,
    jobId,
    action: "application.resume_suggested",
    details: { resume_id: pick.id, name: pick.name, track: pick.track, exact: pick.exact, reason: pick.reason },
  });
}

async function ownStatus({ supabase, user }: Session, statusId: string) {
  const { data, error } = await supabase
    .from("application_statuses")
    .select("id, label, system_key, is_closed")
    .eq("user_id", user.id)
    .eq("id", statusId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return data;
}

// --- automatic follow-ups ---------------------------------------------------------

/**
 * Applies what a status move means for follow-ups (see followUpPlanForMove):
 * schedule one N days after applying, or dismiss the pending ones when the
 * application closes. Internal only, logged, and editable afterwards.
 */
async function applyFollowUpPlan(
  session: Session,
  app: { id: string; job_id: string; applied_at: string | null },
  target: { label: string; system_key: string | null; is_closed: boolean },
) {
  const { supabase, user } = session;
  const { data: pending, error } = await supabase
    .from("follow_up_reminders")
    .select("id")
    .eq("user_id", user.id)
    .eq("application_id", app.id)
    .eq("kind", "application_follow_up")
    .in("status", ["pending", "notified"]);
  if (error) {
    console.error("[applications] follow-up lookup failed", error.message);
    return;
  }
  const profile = await getProfile(user.id);
  const settings = parseFollowUpSettings(profile?.follow_up_settings);
  const plan = followUpPlanForMove({
    target,
    appliedDay: app.applied_at,
    hasPendingFollowUp: (pending ?? []).length > 0,
    settings,
    timeZone: profile?.timezone,
  });
  if (plan.kind === "schedule") {
    const title = "Follow up on your application";
    const { error: insertError } = await supabase.from("follow_up_reminders").insert({
      user_id: user.id,
      application_id: app.id,
      kind: "application_follow_up",
      title,
      due_at: plan.dueAt,
      note: `Scheduled automatically ${settings.afterApplyDays} days after applying. Change or remove it any time.`,
    });
    if (insertError) console.error("[applications] follow-up schedule failed", insertError.message);
    else
      await log(session, {
        applicationId: app.id,
        jobId: app.job_id,
        action: "application.follow_up_scheduled",
        details: { kind: "application_follow_up", title, due_at: plan.dueAt, days: settings.afterApplyDays, automatic: true },
      });
  } else if (plan.kind === "dismiss") {
    const ids = (pending ?? []).map((r) => r.id);
    const { error: dismissError } = await supabase
      .from("follow_up_reminders")
      .update({ status: "dismissed" })
      .eq("user_id", user.id)
      .in("id", ids);
    if (dismissError) console.error("[applications] follow-up dismiss failed", dismissError.message);
    else
      await log(session, {
        applicationId: app.id,
        jobId: app.job_id,
        action: "application.follow_ups_dismissed",
        details: { count: ids.length, status: target.label, automatic: true },
      });
  }
}

// --- duplicate warnings ------------------------------------------------------------

/** What the browser needs to show a duplicate warning. */
export type DuplicateWarning = { jobId: string; title: string; companyName: string; level: string; reasons: string[]; applicationId: string | null; status: string | null };

const toWarning = (r: DuplicateRow): DuplicateWarning => ({
  jobId: r.jobId,
  title: r.title,
  companyName: r.companyName,
  level: r.level,
  reasons: r.reasons,
  applicationId: r.application?.id ?? null,
  status: r.application?.status ?? null,
});

/** Records that the owner saw a duplicate warning and went ahead. Nothing is merged. */
async function logOverride(session: Session, applicationId: string, jobId: string, stage: "create" | "applied", rows: DuplicateRow[]) {
  await log(session, {
    applicationId,
    jobId,
    action: "application.duplicate_warning_overridden",
    details: { stage, matches: warningDetails(rows) },
  });
}

// --- create -------------------------------------------------------------------

export type CreateApplicationState = Result & { existingId?: string; duplicates?: DuplicateWarning[] };

/** The only way an application is created: an explicit submit from a job page. */
export async function createApplication(_prev: CreateApplicationState, formData: FormData): Promise<CreateApplicationState> {
  const session = await requireUser();
  const { supabase, user } = session;
  const parsed = createApplicationSchema.safeParse({
    jobId: formData.get("jobId"),
    statusId: formData.get("statusId"),
    appliedAt: formData.get("appliedAt"),
  });
  if (!parsed.success) return { error: "Check the highlighted fields.", fieldErrors: fieldErrors(parsed.error) };
  const input = parsed.data;

  const { data: job, error: jobError } = await supabase
    .from("jobs")
    .select("id, company_id, title")
    .eq("user_id", user.id)
    .eq("id", input.jobId)
    .maybeSingle();
  if (jobError) return { error: `Could not load the job: ${jobError.message}` };
  if (!job) return { error: "That job no longer exists." };

  const status = await ownStatus(session, input.statusId);
  if (!status) return { error: "Pick a status from your pipeline.", fieldErrors: { statusId: "Unknown status" } };

  // Warn before a second application for what may be the same opening.
  const report = await duplicateReport(supabase, user.id, job.id);
  const repeats = withApplications(report?.duplicates ?? []);
  const confirmed = formData.get("confirmDuplicate") === "1";
  if (repeats.length && !confirmed)
    return {
      error: "This may be the same opening as an application you already have. Check it, then tick “Create anyway” if it's a different one.",
      duplicates: repeats.map(toWarning),
    };

  // Start with the résumé that fits the role; you can change it on the application.
  const pick = pickResume(job.title, await pickableResumes(session));
  const { data, error } = await supabase
    .from("applications")
    .insert({
      user_id: user.id,
      job_id: job.id,
      company_id: job.company_id,
      status_id: status.id,
      resume_id: pick?.id ?? null,
      applied_at: input.appliedAt ?? appliedAtOnStatusChange(status, null, (await getProfile(user.id))?.timezone),
    })
    .select("id, job_id, applied_at")
    .single();

  if (error?.code === UNIQUE_VIOLATION) {
    const { data: existing } = await supabase.from("applications").select("id").eq("user_id", user.id).eq("job_id", job.id).maybeSingle();
    return { error: "This job already has an application.", existingId: existing?.id };
  }
  if (error) return { error: `Could not create the application: ${error.message}` };
  if (repeats.length) await logOverride(session, data.id, job.id, "create", repeats);
  if (pick) await logResumePick(session, data.id, job.id, pick);
  await applyFollowUpPlan(session, data, status);
  redirect(`/applications/${data.id}?created=1`);
}

// --- status -------------------------------------------------------------------

export type MoveResult = Result & { duplicates?: DuplicateWarning[] };

/**
 * Moves an application. Moving into Applied first checks for an application
 * you have already sent for what may be the same opening; then the move waits
 * for `confirmDuplicate` and the override is logged.
 */
export async function moveApplication(applicationId: string, statusId: string, confirmDuplicate = false): Promise<MoveResult> {
  const session = await requireUser();
  const { supabase, user } = session;
  const parsed = z.object({ applicationId: id, statusId: id }).safeParse({ applicationId, statusId });
  if (!parsed.success) return { error: "Invalid request" };

  const { data: app, error: appError } = await supabase
    .from("applications")
    .select("id, job_id, status_id, applied_at")
    .eq("user_id", user.id)
    .eq("id", parsed.data.applicationId)
    .maybeSingle();
  if (appError) return { error: appError.message };
  if (!app) return { error: "That application no longer exists." };
  if (app.status_id === parsed.data.statusId) return { ok: true };

  const status = await ownStatus(session, parsed.data.statusId);
  if (!status) return { error: "Unknown status" };

  let repeats: DuplicateRow[] = [];
  if (status.system_key === "applied") {
    const report = await duplicateReport(supabase, user.id, app.job_id);
    repeats = alreadyApplied(report?.duplicates ?? []).filter((r) => r.application?.id !== app.id);
    if (repeats.length && !confirmDuplicate) return { duplicates: repeats.map(toWarning) };
  }

  const appliedAt = appliedAtOnStatusChange(status, app.applied_at, (await getProfile(user.id))?.timezone);
  const { error } = await supabase
    .from("applications")
    .update({ status_id: status.id, ...(appliedAt ? { applied_at: appliedAt } : {}) })
    .eq("user_id", user.id)
    .eq("id", app.id);
  if (error) return { error: `Could not move the application: ${error.message}` };
  if (repeats.length) await logOverride(session, app.id, app.job_id, "applied", repeats);
  await applyFollowUpPlan(session, { ...app, applied_at: appliedAt ?? app.applied_at }, status);
  refresh();
  return { ok: true };
}

// --- start from the shortlist -----------------------------------------------------

export type StartResult = Result & { created?: number; existing?: number; held?: { jobId: string; title: string }[] };

/**
 * One click from a shortlisted job to an application in Interested. Each job
 * still becomes an application only through this explicit action; jobs that
 * already have one are left alone and counted. A job that may repeat an
 * application you already have (or one started in this same click) is held
 * back: start it from its own page, where the warning can be read.
 */
export async function startApplications(jobIds: string[]): Promise<StartResult> {
  const session = await requireUser();
  const { supabase, user } = session;
  const parsed = z.array(id).min(1).max(100).safeParse([...new Set(jobIds)]);
  if (!parsed.success) return { error: "Invalid request" };

  const [{ data: jobs, error: jobsError }, { data: taken, error: takenError }, statuses] = await Promise.all([
    supabase.from("jobs").select("id, company_id, title").eq("user_id", user.id).in("id", parsed.data),
    supabase.from("applications").select("job_id").eq("user_id", user.id).in("job_id", parsed.data),
    loadStatuses(session),
  ]);
  if (jobsError || takenError) return { error: (jobsError ?? takenError)!.message };
  const status = startStatus(statuses);
  if (!status) return { error: "Your pipeline has no stages. Add one in Settings." };

  const already = new Set((taken ?? []).map((t) => t.job_id));
  const fresh = (jobs ?? []).filter((j) => !already.has(j.id));
  let created = 0;
  let existing = already.size;
  const held: { jobId: string; title: string }[] = [];
  const startedNow = new Set<string>();
  const index = fresh.length ? await lightJobs(supabase, user.id) : [];
  const resumes = fresh.length ? await pickableResumes(session) : [];
  for (const job of fresh) {
    const report = await duplicateReport(supabase, user.id, job.id, index);
    const repeats = (report?.duplicates ?? []).filter((r) => r.application || startedNow.has(r.jobId));
    if (repeats.length) {
      held.push({ jobId: job.id, title: index.find((r) => r.id === job.id)?.title ?? "A job" });
      continue;
    }
    const pick = pickResume(job.title, resumes);
    const { data: started, error } = await supabase
      .from("applications")
      .insert({ user_id: user.id, job_id: job.id, company_id: job.company_id, status_id: status.id, resume_id: pick?.id ?? null })
      .select("id")
      .single();
    if (error?.code === UNIQUE_VIOLATION) existing++;
    else if (error) return { error: `Could not start the application: ${error.message}`, created, existing, held };
    else {
      created++;
      startedNow.add(job.id);
      if (pick) await logResumePick(session, started.id, job.id, pick);
    }
  }
  refresh();
  return { ok: true, created, existing, held };
}

// --- details ------------------------------------------------------------------

const DETAIL_COLUMNS = {
  appliedAt: "applied_at",
  resumeVersion: "resume_version",
  salaryExpectation: "salary_expectation",
  coverLetter: "cover_letter",
  notes: "notes",
} as const;

export async function saveApplicationDetails(_prev: Result, formData: FormData): Promise<Result> {
  const session = await requireUser();
  const { supabase, user } = session;
  const parsed = applicationDetailsSchema.safeParse({
    applicationId: formData.get("applicationId"),
    appliedAt: formData.get("appliedAt"),
    resumeVersion: formData.get("resumeVersion"),
    salaryExpectation: formData.get("salaryExpectation"),
    coverLetter: formData.get("coverLetter"),
    notes: formData.get("notes"),
  });
  if (!parsed.success) return { error: "Check the highlighted fields.", fieldErrors: fieldErrors(parsed.error) };
  const { applicationId, ...values } = parsed.data;

  const { data: before, error: loadError } = await supabase
    .from("applications")
    .select("job_id, applied_at, resume_version, salary_expectation, cover_letter, notes")
    .eq("user_id", user.id)
    .eq("id", applicationId)
    .maybeSingle();
  if (loadError) return { error: loadError.message };
  if (!before) return { error: "That application no longer exists." };

  const update = Object.fromEntries(Object.entries(DETAIL_COLUMNS).map(([key, column]) => [column, values[key as keyof typeof values]])) as {
    [K in (typeof DETAIL_COLUMNS)[keyof typeof DETAIL_COLUMNS]]: string | null;
  };
  const changed = (Object.keys(update) as (keyof typeof update)[]).filter((column) =>
    column === "applied_at" ? !sameDay(before.applied_at, update.applied_at) : (before[column] ?? null) !== update[column],
  );
  if (changed.length === 0) return { ok: true };
  // Only write what changed: an unchanged applied day keeps its stored value.
  const patch: Partial<typeof update> = Object.fromEntries(changed.map((column) => [column, update[column]]));

  const { error } = await supabase.from("applications").update(patch).eq("user_id", user.id).eq("id", applicationId);
  if (error) return { error: `Could not save: ${error.message}` };
  await log(session, { applicationId, jobId: before.job_id, action: "application.updated", details: { fields: changed } });
  refresh();
  return { ok: true };
}

// --- who's involved: employer, agency, recruiter, channel ---------------------------

/** Finds the user's company by normalised name, or records it. */
async function companyByName({ supabase, user }: Session, name: string): Promise<string> {
  const normalized = normalizeCompanyName(name) || name.trim().toLowerCase();
  const find = () => supabase.from("companies").select("id").eq("user_id", user.id).eq("normalized_name", normalized).maybeSingle();
  const found = await find();
  if (found.data) return found.data.id;
  const inserted = await supabase.from("companies").insert({ user_id: user.id, name: name.trim(), normalized_name: normalized }).select("id").single();
  if (inserted.data) return inserted.data.id;
  if (inserted.error?.code === UNIQUE_VIOLATION) {
    const again = await find();
    if (again.data) return again.data.id;
  }
  throw new Error(`Could not record the company: ${inserted.error?.message ?? "unknown error"}`);
}

/**
 * Saves who is involved in an application. Employer, agency and recruiter are
 * kept apart; an undisclosed client is never filled in with a guess (the
 * database refuses it too). Clearing the recruiter unlinks the contact and
 * keeps it.
 */
export async function saveApplicationPeople(_prev: Result, formData: FormData): Promise<Result> {
  const session = await requireUser();
  const { supabase, user } = session;
  const parsed = applicationPeopleSchema.safeParse(Object.fromEntries(
    ["applicationId", "channel", "employerMode", "employerName", "agencyName", "recruiterName", "recruiterEmail", "recruiterLinkedin"].map((k) => [k, formData.get(k) ?? undefined]),
  ));
  if (!parsed.success) return { error: "Check the highlighted fields.", fieldErrors: fieldErrors(parsed.error) };
  const v = parsed.data;

  const { data: app, error: loadError } = await supabase
    .from("applications")
    .select("id, job_id, company_id, agency_company_id, employer_disclosed, recruiter_contact_id, channel, job:jobs!applications_job_id_fkey(company_id, company_name)")
    .eq("user_id", user.id)
    .eq("id", v.applicationId)
    .maybeSingle();
  if (loadError) return { error: loadError.message };
  if (!app) return { error: "That application no longer exists." };
  const job = Array.isArray(app.job) ? app.job[0] : app.job;

  try {
    const agencyId = v.agencyName ? await companyByName(session, v.agencyName) : null;
    const employerId =
      v.employerMode === "undisclosed"
        ? null
        : v.employerMode === "named"
          ? await companyByName(session, v.employerName!)
          : (job?.company_id ?? (job?.company_name ? await companyByName(session, job.company_name) : null));
    if (agencyId && employerId && agencyId === employerId)
      return {
        error: "The agency can't also be the employer.",
        fieldErrors: { agencyName: v.employerMode === "posting" ? "This is the company on the posting. If it's the agency, choose “Not disclosed” or name the employer." : "Same as the employer" },
      };

    let recruiterId: string | null = null;
    if (v.recruiterName) {
      const contact = { name: v.recruiterName, email: v.recruiterEmail, linkedin_url: v.recruiterLinkedin, company_id: agencyId ?? employerId, designation: "Recruiter" };
      let existingId = app.recruiter_contact_id;
      if (!existingId && v.recruiterEmail) {
        const byEmail = await supabase.from("contacts").select("id").eq("user_id", user.id).ilike("email", v.recruiterEmail).maybeSingle();
        existingId = byEmail.data?.id ?? null;
      }
      if (existingId) {
        const { error } = await supabase.from("contacts").update(contact).eq("user_id", user.id).eq("id", existingId);
        if (error?.code === UNIQUE_VIOLATION) return { error: "Another contact already has that email.", fieldErrors: { recruiterEmail: "Already used by another contact" } };
        if (error) return { error: `Could not save the recruiter: ${error.message}` };
        recruiterId = existingId;
      } else {
        const { data, error } = await supabase.from("contacts").insert({ user_id: user.id, source: "manual", ...contact }).select("id").single();
        if (error) return { error: `Could not save the recruiter: ${error.message}` };
        recruiterId = data.id;
      }
    }

    const next = {
      channel: v.channel,
      company_id: employerId,
      agency_company_id: agencyId,
      employer_disclosed: v.employerMode !== "undisclosed",
      recruiter_contact_id: recruiterId,
    };
    const changed = (Object.keys(next) as (keyof typeof next)[]).filter((k) => (app[k] ?? null) !== next[k]);
    if (changed.length === 0 && !v.recruiterName) return { ok: true };
    if (changed.length) {
      const { error } = await supabase.from("applications").update(next).eq("user_id", user.id).eq("id", app.id);
      if (error) return { error: `Could not save: ${error.message}` };
    }
    await log(session, {
      applicationId: app.id,
      jobId: app.job_id,
      action: "application.people_updated",
      details: { fields: changed.length ? changed : ["recruiter_contact_id"], channel: v.channel, employer: v.employerMode, agency: v.agencyName, recruiter: v.recruiterName },
    });
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Could not save" };
  }
  refresh();
  return { ok: true };
}

// --- interview and follow-up dates -------------------------------------------------

export async function addApplicationDate(input: {
  applicationId: string;
  kind: string;
  title: string;
  dueAt: string | null;
  note?: string;
}): Promise<Result> {
  const session = await requireUser();
  const { supabase, user } = session;
  const parsed = applicationDateSchema.safeParse(input);
  if (!parsed.success) return { error: "Check the highlighted fields.", fieldErrors: fieldErrors(parsed.error) };
  const d = parsed.data;

  const { data: app } = await supabase.from("applications").select("id, job_id").eq("user_id", user.id).eq("id", d.applicationId).maybeSingle();
  if (!app) return { error: "That application no longer exists." };

  const { error } = await supabase.from("follow_up_reminders").insert({
    user_id: user.id,
    application_id: app.id,
    kind: d.kind,
    title: d.title,
    due_at: d.dueAt,
    note: d.note,
  });
  if (error) return { error: `Could not add the date: ${error.message}` };
  await log(session, { applicationId: app.id, jobId: app.job_id, action: "application.date_added", details: { kind: d.kind, title: d.title, due_at: d.dueAt } });
  refresh();
  return { ok: true };
}

export async function setApplicationDateDone(reminderId: string, done: boolean): Promise<Result> {
  const session = await requireUser();
  const { supabase, user } = session;
  if (!id.safeParse(reminderId).success) return { error: "Invalid request" };
  const { data, error } = await supabase
    .from("follow_up_reminders")
    .update({ status: done ? "done" : "pending", completed_at: done ? new Date().toISOString() : null })
    .eq("user_id", user.id)
    .eq("id", reminderId)
    .select("application_id, kind, title")
    .maybeSingle();
  if (error) return { error: error.message };
  if (!data) return { error: "That date no longer exists." };
  await log(session, {
    applicationId: data.application_id,
    jobId: null,
    action: done ? "application.date_done" : "application.date_reopened",
    details: { kind: data.kind, title: data.title },
  });
  refresh();
  return { ok: true };
}

export async function deleteApplicationDate(reminderId: string): Promise<Result> {
  const session = await requireUser();
  const { supabase, user } = session;
  if (!id.safeParse(reminderId).success) return { error: "Invalid request" };
  const { data, error } = await supabase
    .from("follow_up_reminders")
    .delete()
    .eq("user_id", user.id)
    .eq("id", reminderId)
    .select("application_id, kind, title")
    .maybeSingle();
  if (error) return { error: error.message };
  if (!data) return { error: "That date no longer exists." };
  await log(session, { applicationId: data.application_id, jobId: null, action: "application.date_removed", details: { kind: data.kind, title: data.title } });
  refresh();
  return { ok: true };
}

// --- delete -------------------------------------------------------------------

/** Removes the application (its dates and history go with it); the job stays. */
export async function deleteApplication(applicationId: string): Promise<Result> {
  const session = await requireUser();
  const { supabase, user } = session;
  if (!id.safeParse(applicationId).success) return { error: "Invalid request" };
  const { data, error } = await supabase
    .from("applications")
    .delete()
    .eq("user_id", user.id)
    .eq("id", applicationId)
    .select("job_id")
    .maybeSingle();
  if (error) return { error: error.message };
  if (!data) return { error: "That application no longer exists." };
  // Kept on the job's history: the application's own rows were deleted with it.
  await supabase.from("activity_log").insert({
    user_id: user.id,
    entity_type: "application",
    entity_id: applicationId,
    job_id: data.job_id,
    action: "application.deleted",
  });
  redirect(`/jobs/${data.job_id}?application=deleted`);
}

// --- pipeline statuses (Settings) ----------------------------------------------

async function loadStatuses({ supabase, user }: Session) {
  const { data, error } = await supabase
    .from("application_statuses")
    .select("id, label, position, system_key, is_closed")
    .eq("user_id", user.id);
  if (error) throw new Error(error.message);
  return data ?? [];
}

async function applyPositions({ supabase, user }: Session, updates: { id: string; position: number }[]) {
  for (const u of updates) {
    const { error } = await supabase.from("application_statuses").update({ position: u.position }).eq("user_id", user.id).eq("id", u.id);
    if (error) return error.message;
  }
  return null;
}

export async function createStatus(input: { label: string; isClosed: boolean }): Promise<Result> {
  const session = await requireUser();
  const parsed = newStatusSchema.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Invalid status" };
  const statuses = await loadStatuses(session);
  if (labelTaken(statuses, parsed.data.label)) return { error: `You already have a status called “${parsed.data.label}”.` };

  const { position, updates } = placeNewStatus(statuses, parsed.data.isClosed);
  const moveError = await applyPositions(session, updates);
  if (moveError) return { error: `Could not make room for the status: ${moveError}` };
  const { error } = await session.supabase.from("application_statuses").insert({
    user_id: session.user.id,
    label: parsed.data.label,
    is_closed: parsed.data.isClosed,
    position,
  });
  if (error?.code === UNIQUE_VIOLATION) return { error: `You already have a status called “${parsed.data.label}”.` };
  if (error) return { error: `Could not add the status: ${error.message}` };
  refresh();
  return { ok: true };
}

export async function renameStatus(statusId: string, label: string): Promise<Result> {
  const session = await requireUser();
  const parsedId = id.safeParse(statusId);
  const parsedLabel = statusLabelSchema.safeParse(label);
  if (!parsedId.success) return { error: "Invalid request" };
  if (!parsedLabel.success) return { error: parsedLabel.error.issues[0]?.message ?? "Invalid name" };
  const statuses = await loadStatuses(session);
  if (labelTaken(statuses, parsedLabel.data, statusId)) return { error: `You already have a status called “${parsedLabel.data}”.` };
  const { data, error } = await session.supabase
    .from("application_statuses")
    .update({ label: parsedLabel.data })
    .eq("user_id", session.user.id)
    .eq("id", statusId)
    .select("id");
  if (error?.code === UNIQUE_VIOLATION) return { error: `You already have a status called “${parsedLabel.data}”.` };
  if (error) return { error: error.message };
  if (!data?.length) return { error: "That status no longer exists." };
  refresh();
  return { ok: true };
}

export async function setStatusClosed(statusId: string, isClosed: boolean): Promise<Result> {
  const session = await requireUser();
  if (!id.safeParse(statusId).success) return { error: "Invalid request" };
  const { error } = await session.supabase
    .from("application_statuses")
    .update({ is_closed: isClosed })
    .eq("user_id", session.user.id)
    .eq("id", statusId);
  if (error) return { error: error.message };
  refresh();
  return { ok: true };
}

export async function moveStatus(statusId: string, direction: "up" | "down"): Promise<Result> {
  const session = await requireUser();
  if (!id.safeParse(statusId).success || (direction !== "up" && direction !== "down")) return { error: "Invalid request" };
  const updates = reorderStatuses(await loadStatuses(session), statusId, direction);
  const moveError = await applyPositions(session, updates);
  if (moveError) return { error: `Could not reorder: ${moveError}` };
  refresh();
  return { ok: true };
}

export async function deleteStatus(statusId: string): Promise<Result> {
  const session = await requireUser();
  if (!id.safeParse(statusId).success) return { error: "Invalid request" };
  // RLS only lets custom statuses (system_key is null) be deleted; the FK
  // refuses while any application uses it.
  const { data, error } = await session.supabase
    .from("application_statuses")
    .delete()
    .eq("user_id", session.user.id)
    .eq("id", statusId)
    .select("id");
  if (error?.code === FOREIGN_KEY_VIOLATION) return { error: "Move its applications to another status first." };
  if (error) return { error: error.message };
  if (!data?.length) return { error: "Default statuses can be renamed or reordered, not deleted." };
  refresh();
  return { ok: true };
}

// --- follow-up settings (Settings) ---------------------------------------------

export async function saveFollowUpSettings(_prev: Result, formData: FormData): Promise<Result> {
  const { supabase, user } = await requireUser();
  const parsed = followUpSettingsSchema.safeParse({ afterApplyDays: formData.get("afterApplyDays") });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Invalid number", fieldErrors: fieldErrors(parsed.error) };
  const outreachRaw = formData.get("afterOutreachDays");
  const outreach = outreachRaw === null ? null : outreachDaysSchema.safeParse(outreachRaw);
  if (outreach && !outreach.success) return { error: outreach.error.issues[0]?.message ?? "Invalid number", fieldErrors: { afterOutreachDays: outreach.error.issues[0]?.message ?? "Invalid number" } };
  const profile = await getProfile(user.id);
  const current = (profile?.follow_up_settings ?? {}) as Record<string, Json>;
  const { error } = await supabase
    .from("profiles")
    .update({ follow_up_settings: { ...current, afterApplyDays: parsed.data.afterApplyDays, ...(outreach?.success ? { afterOutreachDays: outreach.data } : {}) } })
    .eq("id", user.id);
  if (error) return { error: `Could not save: ${error.message}` };
  await supabase.from("activity_log").insert({
    user_id: user.id,
    entity_type: "profile",
    entity_id: user.id,
    action: "profile.follow_up_settings_updated",
    details: { afterApplyDays: parsed.data.afterApplyDays, ...(outreach?.success ? { afterOutreachDays: outreach.data } : {}) },
  });
  refresh();
  return { ok: true };
}
