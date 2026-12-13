"use server";

import { refresh } from "next/cache";
import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { offerSchema, prepSchema, roundNoteSchema } from "@/lib/interviews/schema";
import type { Json } from "@/lib/supabase/database.types";

// Interview prep, round notes and offers (Phase 5F). Saving an offer never
// moves the application: you move it to Offer yourself. Every query filters on
// user_id on top of RLS, and every change is logged.

type Session = Awaited<ReturnType<typeof requireUser>>;
type Result = { ok?: boolean; error?: string; fieldErrors?: Record<string, string> };

const fieldErrors = (e: z.ZodError) => Object.fromEntries(e.issues.map((i) => [String(i.path[0] ?? "form"), i.message]));

async function log({ supabase, user }: Session, entry: { entityType: "application" | "offer"; entityId: string; applicationId: string; action: string; details?: Record<string, Json> }) {
  const { error } = await supabase.from("activity_log").insert({
    user_id: user.id,
    entity_type: entry.entityType,
    entity_id: entry.entityId,
    application_id: entry.applicationId,
    action: entry.action,
    details: entry.details ?? {},
  });
  if (error) console.error("[interviews] activity log failed", entry.action, error.message);
}

async function ownApplication({ supabase, user }: Session, applicationId: string) {
  const { data } = await supabase.from("applications").select("id").eq("user_id", user.id).eq("id", applicationId).maybeSingle();
  return data;
}

export async function savePrep(_prev: Result, formData: FormData): Promise<Result> {
  const session = await requireUser();
  const { supabase, user } = session;
  const parsed = prepSchema.safeParse({
    applicationId: formData.get("applicationId"),
    research: formData.get("research"),
    questionsToAsk: formData.get("questionsToAsk"),
    notes: formData.get("notes"),
  });
  if (!parsed.success) return { error: "Check the highlighted fields.", fieldErrors: fieldErrors(parsed.error) };
  const v = parsed.data;
  if (!(await ownApplication(session, v.applicationId))) return { error: "That application no longer exists." };

  const { error } = await supabase
    .from("interview_prep")
    .upsert({ application_id: v.applicationId, user_id: user.id, research: v.research, questions_to_ask: v.questionsToAsk, notes: v.notes }, { onConflict: "application_id" });
  if (error) return { error: `Could not save the prep sheet: ${error.message}` };
  await log(session, { entityType: "application", entityId: v.applicationId, applicationId: v.applicationId, action: "application.prep_updated" });
  refresh();
  return { ok: true };
}

export async function saveRoundNote(input: { reminderId: string; note: string }): Promise<Result> {
  const session = await requireUser();
  const { supabase, user } = session;
  const parsed = roundNoteSchema.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Invalid request" };
  const { data, error } = await supabase
    .from("follow_up_reminders")
    .update({ note: parsed.data.note })
    .eq("user_id", user.id)
    .eq("id", parsed.data.reminderId)
    .eq("kind", "interview")
    .select("application_id, title")
    .maybeSingle();
  if (error) return { error: error.message };
  if (!data?.application_id) return { error: "That interview no longer exists." };
  await log(session, { entityType: "application", entityId: data.application_id, applicationId: data.application_id, action: "application.round_notes_updated", details: { title: data.title } });
  refresh();
  return { ok: true };
}

export async function saveOffer(_prev: Result, formData: FormData): Promise<Result> {
  const session = await requireUser();
  const { supabase, user } = session;
  const parsed = offerSchema.safeParse(Object.fromEntries(["applicationId", "currency", "baseAmount", "basePeriod", "bonusAmount", "signingBonus", "equitySummary", "equityAnnualValue", "benefits", "workplaceType", "location", "employmentType", "startDate", "decisionDeadline", "receivedOn", "status", "notes"].map((k) => [k, formData.get(k) ?? undefined])));
  if (!parsed.success) return { error: "Check the highlighted fields.", fieldErrors: fieldErrors(parsed.error) };
  const v = parsed.data;
  if (!(await ownApplication(session, v.applicationId))) return { error: "That application no longer exists." };

  const row = {
    currency: v.currency,
    base_amount: v.baseAmount as number,
    base_period: v.basePeriod,
    bonus_amount: v.bonusAmount,
    signing_bonus: v.signingBonus,
    equity_summary: v.equitySummary,
    equity_annual_value: v.equityAnnualValue,
    benefits: v.benefits,
    workplace_type: v.workplaceType,
    location: v.location,
    employment_type: v.employmentType,
    start_date: v.startDate,
    decision_deadline: v.decisionDeadline,
    status: v.status,
    notes: v.notes,
    ...(v.receivedOn ? { received_on: v.receivedOn } : {}),
  };
  const { data: before } = await supabase.from("offers").select("*").eq("user_id", user.id).eq("application_id", v.applicationId).maybeSingle();
  if (before) {
    const changed = (Object.keys(row) as (keyof typeof row)[]).filter((k) => String(row[k] ?? "") !== String((before as Record<string, unknown>)[k] ?? ""));
    if (!changed.length) return { ok: true };
    const { error } = await supabase.from("offers").update(row).eq("user_id", user.id).eq("id", before.id);
    if (error) return { error: `Could not save the offer: ${error.message}` };
    await log(session, {
      entityType: "offer",
      entityId: before.id,
      applicationId: v.applicationId,
      action: "offer.updated",
      details: { fields: changed, ...(changed.includes("status") ? { from: before.status, to: v.status } : {}) },
    });
  } else {
    const { data, error } = await supabase.from("offers").insert({ ...row, user_id: user.id, application_id: v.applicationId }).select("id").single();
    if (error) return { error: `Could not save the offer: ${error.message}` };
    await log(session, { entityType: "offer", entityId: data.id, applicationId: v.applicationId, action: "offer.recorded", details: { currency: v.currency } });
  }
  refresh();
  return { ok: true };
}

export async function deleteOffer(applicationId: string): Promise<Result> {
  const session = await requireUser();
  const { supabase, user } = session;
  if (!z.uuid().safeParse(applicationId).success) return { error: "Invalid request" };
  const { data, error } = await supabase.from("offers").delete().eq("user_id", user.id).eq("application_id", applicationId).select("id").maybeSingle();
  if (error) return { error: error.message };
  if (!data) return { error: "That offer no longer exists." };
  await log(session, { entityType: "offer", entityId: data.id, applicationId, action: "offer.deleted" });
  refresh();
  return { ok: true };
}
