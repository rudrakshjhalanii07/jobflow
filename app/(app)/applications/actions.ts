"use server";

import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { getProfile, requireUser } from "@/lib/auth";
import {
  applicationDateSchema,
  applicationDetailsSchema,
  appliedAtOnStatusChange,
  createApplicationSchema,
  labelTaken,
  newStatusSchema,
  sameDay,
  placeNewStatus,
  reorderStatuses,
  statusLabelSchema,
} from "@/lib/applications/schema";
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

// --- create -------------------------------------------------------------------

export type CreateApplicationState = Result & { existingId?: string };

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
    .select("id, company_id")
    .eq("user_id", user.id)
    .eq("id", input.jobId)
    .maybeSingle();
  if (jobError) return { error: `Could not load the job: ${jobError.message}` };
  if (!job) return { error: "That job no longer exists." };

  const status = await ownStatus(session, input.statusId);
  if (!status) return { error: "Pick a status from your pipeline.", fieldErrors: { statusId: "Unknown status" } };

  const { data, error } = await supabase
    .from("applications")
    .insert({
      user_id: user.id,
      job_id: job.id,
      company_id: job.company_id,
      status_id: status.id,
      applied_at: input.appliedAt ?? appliedAtOnStatusChange(status, null, (await getProfile(user.id))?.timezone),
    })
    .select("id")
    .single();

  if (error?.code === UNIQUE_VIOLATION) {
    const { data: existing } = await supabase.from("applications").select("id").eq("user_id", user.id).eq("job_id", job.id).maybeSingle();
    return { error: "This job already has an application.", existingId: existing?.id };
  }
  if (error) return { error: `Could not create the application: ${error.message}` };
  redirect(`/applications/${data.id}?created=1`);
}

// --- status -------------------------------------------------------------------

export async function moveApplication(applicationId: string, statusId: string): Promise<Result> {
  const session = await requireUser();
  const { supabase, user } = session;
  const parsed = z.object({ applicationId: id, statusId: id }).safeParse({ applicationId, statusId });
  if (!parsed.success) return { error: "Invalid request" };

  const { data: app, error: appError } = await supabase
    .from("applications")
    .select("id, status_id, applied_at")
    .eq("user_id", user.id)
    .eq("id", parsed.data.applicationId)
    .maybeSingle();
  if (appError) return { error: appError.message };
  if (!app) return { error: "That application no longer exists." };
  if (app.status_id === parsed.data.statusId) return { ok: true };

  const status = await ownStatus(session, parsed.data.statusId);
  if (!status) return { error: "Unknown status" };

  const appliedAt = appliedAtOnStatusChange(status, app.applied_at, (await getProfile(user.id))?.timezone);
  const { error } = await supabase
    .from("applications")
    .update({ status_id: status.id, ...(appliedAt ? { applied_at: appliedAt } : {}) })
    .eq("user_id", user.id)
    .eq("id", app.id);
  if (error) return { error: `Could not move the application: ${error.message}` };
  refresh();
  return { ok: true };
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
