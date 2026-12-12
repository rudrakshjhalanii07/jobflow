"use server";

import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { formatDay } from "@/lib/format";
import { firstOf } from "@/lib/jobs/queries";
import { blocking, checkText, type Grounding, type JobContext } from "@/lib/materials/grounding";
import { applicationContext, groundingInputs } from "@/lib/materials/queries";
import { channelOf, OUTREACH_KINDS, outreachActions, outreachEditSchema, outreachFollowUpDays } from "@/lib/outreach/schema";
import { outreachDraft } from "@/lib/outreach/templates";
import type { Json } from "@/lib/supabase/database.types";

// Outreach: drafted from templates, checked against your experience library,
// approved by you, then copied or turned into a Gmail draft by the Apps
// Script. Nothing here sends anything. Every query filters on user_id on top
// of RLS.

type Session = Awaited<ReturnType<typeof requireUser>>;
type Result = { ok?: boolean; error?: string; fieldErrors?: Record<string, string>; id?: string; issues?: string[] };

const id = z.uuid();
const toJson = (v: unknown) => v as Json;

async function log(
  { supabase, user }: Session,
  outreach: { id: string; application_id: string | null },
  action: string,
  details: Record<string, Json> = {},
) {
  const { error } = await supabase.from("activity_log").insert({
    user_id: user.id,
    entity_type: "outreach",
    entity_id: outreach.id,
    application_id: outreach.application_id,
    action,
    details,
  });
  if (error) console.error("[outreach] activity log failed", action, error.message);
}

async function own({ supabase, user }: Session, outreachId: string) {
  const { data, error } = await supabase
    .from("outreach")
    .select("id, kind, channel, status, subject, body, to_email, gmail_thread_id, gmail_draft_id, draft_requested_at, application_id, contact_id, contact:contacts!outreach_contact_id_fkey(name, company:companies!contacts_company_id_fkey(name))")
    .eq("user_id", user.id)
    .eq("id", outreachId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return data;
}

/** The job context grounding may use: the application's job, or the contact's company. */
async function contextFor(session: Session, o: { application_id: string | null; contact?: unknown }): Promise<JobContext | null> {
  if (o.application_id) return (await applicationContext(session.supabase, session.user.id, o.application_id))?.context ?? null;
  const contact = firstOf(o.contact as { name: string; company: unknown } | { name: string; company: unknown }[] | null);
  const company = firstOf(contact?.company as { name: string } | { name: string }[] | null);
  return company ? { companyName: company.name } : null;
}

async function ground(session: Session, text: string, o: { application_id: string | null; contact?: unknown }): Promise<Grounding> {
  const context = await contextFor(session, o);
  const { corpus } = await groundingInputs(session.supabase, session.user.id, context);
  return checkText(text, corpus);
}

// --- create ------------------------------------------------------------------------

const createSchema = z.object({
  kind: z.enum(OUTREACH_KINDS),
  applicationId: id.optional(),
  contactId: id.optional(),
  /** Answering an email: the draft becomes a reply in its Gmail thread. */
  replyToMailId: id.optional(),
});

/**
 * A new outreach draft from a template, for an application and/or a contact.
 * The draft quotes your library and leaves [[placeholders]]; approval checks it.
 */
export async function createOutreach(input: z.input<typeof createSchema>): Promise<Result> {
  const session = await requireUser();
  const { supabase, user } = session;
  const parsed = createSchema.safeParse(input);
  if (!parsed.success) return { error: "Choose what kind of message to write." };
  let { applicationId, contactId } = parsed.data;
  const { kind, replyToMailId } = parsed.data;

  let reply: { thread: string; to: string; subject: string } | null = null;
  if (replyToMailId) {
    const { data: mail } = await supabase
      .from("mail_messages")
      .select("gmail_thread_id, from_email, subject, application_id, contact_id")
      .eq("user_id", user.id)
      .eq("id", replyToMailId)
      .maybeSingle();
    if (!mail) return { error: "That email is no longer in JobFlow." };
    reply = { thread: mail.gmail_thread_id, to: mail.from_email, subject: /^re:/i.test(mail.subject) ? mail.subject : `Re: ${mail.subject}` };
    applicationId ??= mail.application_id ?? undefined;
    contactId ??= mail.contact_id ?? undefined;
  }

  const [ctx, contactRow] = await Promise.all([
    applicationId ? applicationContext(supabase, user.id, applicationId) : Promise.resolve(null),
    contactId
      ? supabase.from("contacts").select("id, name, email, company:companies!contacts_company_id_fkey(id, name)").eq("user_id", user.id).eq("id", contactId).maybeSingle()
      : Promise.resolve({ data: null, error: null }),
  ]);
  if (applicationId && !ctx) return { error: "That application no longer exists." };
  if (contactRow.error) return { error: contactRow.error.message };
  if (contactId && !contactRow.data) return { error: "That contact no longer exists." };

  // Default recipient: the given contact, else the application's recruiter.
  let contact = contactRow.data;
  if (!contact && applicationId) {
    const { data: app } = await supabase
      .from("applications")
      .select("recruiter:contacts!applications_recruiter_owner_fk(id, name, email, company:companies!contacts_company_id_fkey(id, name))")
      .eq("user_id", user.id)
      .eq("id", applicationId)
      .maybeSingle();
    contact = firstOf(app?.recruiter) ?? null;
  }
  const contactCompany = firstOf(contact?.company ?? null);

  let appliedOn: string | null = null;
  if (applicationId && kind === "application_follow_up") {
    const { data } = await supabase.from("applications").select("applied_at").eq("user_id", user.id).eq("id", applicationId).maybeSingle();
    appliedOn = data?.applied_at ? formatDay(data.applied_at) : null;
  }

  const { entries, profile, corpus } = await groundingInputs(supabase, user.id, ctx?.context ?? (contactCompany ? { companyName: contactCompany.name } : null));
  const draft = outreachDraft({
    kind,
    entries,
    profile,
    job: ctx?.job ?? null,
    contact: contact ? { name: contact.name, companyName: contactCompany?.name ?? null } : null,
    appliedOn,
  });
  const subject = reply?.subject ?? draft.subject;
  const grounding = checkText(draft.body, corpus);

  const { data, error } = await supabase
    .from("outreach")
    .insert({
      user_id: user.id,
      application_id: applicationId ?? null,
      contact_id: contact?.id ?? null,
      company_id: contactCompany?.id ?? null,
      channel: channelOf(kind),
      kind,
      subject: channelOf(kind) === "email" ? subject : null,
      body: draft.body,
      to_email: channelOf(kind) === "email" ? (reply?.to ?? contact?.email ?? null) : null,
      gmail_thread_id: reply?.thread ?? null,
      template_key: kind,
      grounding: toJson(grounding),
    })
    .select("id, application_id")
    .single();
  if (error) return { error: `Could not create the draft: ${error.message}` };
  await log(session, data, "outreach.drafted", { kind, notes: draft.notes, reply: Boolean(reply) });
  redirect(`/outreach/${data.id}?new=1`);
}

// --- edit and approve ------------------------------------------------------------------

export async function saveOutreach(_prev: Result, formData: FormData): Promise<Result> {
  const session = await requireUser();
  const { supabase, user } = session;
  const parsed = outreachEditSchema.safeParse({
    outreachId: formData.get("outreachId"),
    kind: formData.get("kind"),
    toEmail: formData.get("toEmail"),
    subject: formData.get("subject"),
    body: formData.get("body"),
  });
  if (!parsed.success) return { error: "Check the highlighted fields.", fieldErrors: Object.fromEntries(parsed.error.issues.map((i) => [String(i.path[0] ?? "form"), i.message])) };
  const v = parsed.data;
  const current = await own(session, v.outreachId);
  if (!current) return { error: "That outreach no longer exists." };
  if (!outreachActions(current).edit) return { error: "Sent or cancelled messages can't be edited." };
  if (channelOf(v.kind) !== current.channel) return { error: "Email and LinkedIn messages can't be switched; start a new one." };

  const grounding = await ground(session, v.body, current);
  const { data, error } = await supabase
    .from("outreach")
    .update({ kind: v.kind, to_email: current.channel === "email" ? (v.toEmail ?? null) : null, subject: current.channel === "email" ? (v.subject ?? null) : null, body: v.body, grounding: toJson(grounding) })
    .eq("user_id", user.id)
    .eq("id", current.id)
    .select("status")
    .single();
  if (error) return { error: `Could not save: ${error.message}` };
  await log(session, current, "outreach.updated", { unapproved: current.status === "approved" && data.status === "draft" });
  refresh();
  return { ok: true };
}

/** Approves after checking the text again, now. With problems, only when you say so; the override is logged. */
export async function approveOutreach(input: { outreachId: string; override?: boolean }): Promise<Result> {
  if (!id.safeParse(input.outreachId).success) return { error: "Unknown outreach." };
  const session = await requireUser();
  const current = await own(session, input.outreachId);
  if (!current) return { error: "That outreach no longer exists." };
  if (!outreachActions(current).approve) return { error: "Only drafts can be approved." };
  if (current.channel === "email" && !current.to_email && !current.gmail_thread_id) return { error: "Add the recipient's email first." };
  if (current.channel === "email" && !current.subject?.trim() && !current.gmail_thread_id) return { error: "Add a subject first." };
  const grounding = await ground(session, current.body, current);
  const blocks = blocking(grounding);
  if (blocks.length && !input.override) {
    await session.supabase.from("outreach").update({ grounding: toJson(grounding) }).eq("user_id", session.user.id).eq("id", current.id);
    refresh();
    return { error: `${blocks.length} thing${blocks.length === 1 ? "" : "s"} to check before approving.`, issues: blocks.map((b) => b.message) };
  }
  const { error } = await session.supabase
    .from("outreach")
    .update({ status: "approved", approved_at: new Date().toISOString(), grounding: toJson(grounding) })
    .eq("user_id", session.user.id)
    .eq("id", current.id);
  if (error) return { error: `Could not approve: ${error.message}` };
  await log(session, current, "outreach.approved", { overridden: toJson(blocks.map((b) => ({ kind: b.kind, text: b.text, message: b.message }))) });
  refresh();
  return { ok: true };
}

export async function unapproveOutreach(outreachId: string): Promise<Result> {
  if (!id.safeParse(outreachId).success) return { error: "Unknown outreach." };
  const session = await requireUser();
  const current = await own(session, outreachId);
  if (!current || current.status !== "approved") return { error: "Only approved messages can go back to draft." };
  if (current.gmail_draft_id) return { error: "It's already a Gmail draft. Delete the draft in Gmail first; JobFlow notices on its next run." };
  const { error } = await session.supabase
    .from("outreach")
    .update({ status: "draft", approved_at: null, draft_requested_at: null })
    .eq("user_id", session.user.id)
    .eq("id", current.id);
  if (error) return { error: error.message };
  await log(session, current, "outreach.unapproved");
  refresh();
  return { ok: true };
}

// --- Gmail draft ---------------------------------------------------------------------

/** Asks the Apps Script to create a Gmail draft on its next run (within 15 minutes). It never sends. */
export async function requestGmailDraft(outreachId: string, cancel = false): Promise<Result> {
  if (!id.safeParse(outreachId).success) return { error: "Unknown outreach." };
  const session = await requireUser();
  const current = await own(session, outreachId);
  if (!current) return { error: "That outreach no longer exists." };
  const can = outreachActions(current);
  if (cancel ? !can.cancelDraftRequest : !can.requestDraft) return { error: cancel ? "There's no pending draft request." : "Approve the email (with a recipient) first." };
  const { error } = await session.supabase
    .from("outreach")
    .update({ draft_requested_at: cancel ? null : new Date().toISOString() })
    .eq("user_id", session.user.id)
    .eq("id", current.id);
  if (error) return { error: error.message };
  await log(session, current, cancel ? "outreach.gmail_draft_cancelled" : "outreach.gmail_draft_requested");
  refresh();
  return { ok: true };
}

// --- sent, replied, cancelled ----------------------------------------------------------

async function dismissFollowUps(session: Session, outreachId: string) {
  await session.supabase
    .from("follow_up_reminders")
    .update({ status: "dismissed" })
    .eq("user_id", session.user.id)
    .eq("outreach_id", outreachId)
    .in("status", ["pending", "notified"]);
}

/** You sent it yourself (Gmail, LinkedIn…). Schedules a follow-up per Settings. */
export async function markOutreachSent(outreachId: string): Promise<Result> {
  if (!id.safeParse(outreachId).success) return { error: "Unknown outreach." };
  const session = await requireUser();
  const { supabase, user } = session;
  const current = await own(session, outreachId);
  if (!current) return { error: "That outreach no longer exists." };
  if (!outreachActions(current).markSent) return { error: "Approve it first, then mark it sent once you've sent it." };
  const sentAt = new Date().toISOString();
  const { error } = await supabase.from("outreach").update({ status: "sent", sent_at: sentAt }).eq("user_id", user.id).eq("id", current.id);
  if (error) return { error: error.message };
  const { data: profile } = await supabase.from("profiles").select("follow_up_settings").eq("id", user.id).maybeSingle();
  const days = outreachFollowUpDays(profile?.follow_up_settings);
  let dueAt: string | null = null;
  if (days > 0) {
    dueAt = new Date(Date.parse(sentAt) + days * 86_400_000).toISOString();
    const { error: fError } = await supabase.from("follow_up_reminders").insert({
      user_id: user.id,
      application_id: current.application_id,
      outreach_id: current.id,
      kind: "outreach_follow_up",
      title: `Follow up: ${current.subject ?? (current.channel === "linkedin" ? "your LinkedIn message" : "your email")}`.slice(0, 200),
      due_at: dueAt,
      note: `Scheduled automatically ${days} days after you sent it. Done or remove it any time.`,
    });
    if (fError) console.error("[outreach] follow-up failed", fError.message);
  }
  await log(session, current, "outreach.sent", { via: "marked", follow_up_due: dueAt });
  refresh();
  return { ok: true };
}

export async function markOutreachReplied(outreachId: string): Promise<Result> {
  if (!id.safeParse(outreachId).success) return { error: "Unknown outreach." };
  const session = await requireUser();
  const current = await own(session, outreachId);
  if (!current) return { error: "That outreach no longer exists." };
  if (!outreachActions(current).markReplied) return { error: "Only sent messages can be marked replied." };
  const { error } = await session.supabase.from("outreach").update({ status: "replied", replied_at: new Date().toISOString() }).eq("user_id", session.user.id).eq("id", current.id);
  if (error) return { error: error.message };
  await dismissFollowUps(session, current.id);
  await log(session, current, "outreach.replied");
  refresh();
  return { ok: true };
}

export async function cancelOutreach(outreachId: string): Promise<Result> {
  if (!id.safeParse(outreachId).success) return { error: "Unknown outreach." };
  const session = await requireUser();
  const current = await own(session, outreachId);
  if (!current) return { error: "That outreach no longer exists." };
  if (!outreachActions(current).cancel) return { error: "Sent messages can't be cancelled." };
  if (current.gmail_draft_id) return { error: "It's a Gmail draft. Delete the draft in Gmail; JobFlow notices on its next run." };
  const { error } = await session.supabase.from("outreach").update({ status: "cancelled", draft_requested_at: null }).eq("user_id", session.user.id).eq("id", current.id);
  if (error) return { error: error.message };
  await dismissFollowUps(session, current.id);
  await log(session, current, "outreach.cancelled");
  refresh();
  return { ok: true };
}

export async function deleteOutreach(outreachId: string): Promise<Result> {
  if (!id.safeParse(outreachId).success) return { error: "Unknown outreach." };
  const session = await requireUser();
  const current = await own(session, outreachId);
  if (!current) return { error: "That outreach no longer exists." };
  if (!["draft", "cancelled"].includes(current.status)) return { error: "Only drafts and cancelled messages can be deleted; sent ones stay as history." };
  const { error } = await session.supabase.from("outreach").delete().eq("user_id", session.user.id).eq("id", current.id);
  if (error) return { error: error.message };
  await log(session, { id: current.id, application_id: current.application_id }, "outreach.deleted", { kind: current.kind, subject: current.subject });
  redirect("/outreach");
}

