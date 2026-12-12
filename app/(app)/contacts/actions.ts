"use server";

import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { normalizeCompanyName } from "@/lib/ingestion/normalize";
import { contactSchema } from "@/lib/outreach/schema";
import { postingEmails } from "@/lib/outreach/extract";
import type { Json } from "@/lib/supabase/database.types";

// Contacts: people you can write to, each with where they came from. An email
// is "verified" only when you say so or when that address wrote to you (seen
// through Gmail); nothing is pattern-guessed. Every query filters on user_id
// on top of RLS.

type Session = Awaited<ReturnType<typeof requireUser>>;
type Result = { ok?: boolean; error?: string; fieldErrors?: Record<string, string>; id?: string };

const UNIQUE_VIOLATION = "23505";
const id = z.uuid();

async function log({ supabase, user }: Session, contactId: string | null, action: string, details: Record<string, Json> = {}, applicationId: string | null = null) {
  const { error } = await supabase.from("activity_log").insert({ user_id: user.id, entity_type: "contact", entity_id: contactId, application_id: applicationId, action, details });
  if (error) console.error("[contacts] activity log failed", action, error.message);
}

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

export async function saveContact(_prev: Result, formData: FormData): Promise<Result> {
  const session = await requireUser();
  const { supabase, user } = session;
  const parsed = contactSchema.safeParse({
    contactId: formData.get("contactId"),
    name: formData.get("name"),
    designation: formData.get("designation"),
    role: formData.get("role"),
    companyName: formData.get("companyName"),
    email: formData.get("email"),
    linkedinUrl: formData.get("linkedinUrl"),
    notes: formData.get("notes"),
    verified: formData.get("verified"),
  });
  if (!parsed.success) return { error: "Check the highlighted fields.", fieldErrors: Object.fromEntries(parsed.error.issues.map((i) => [String(i.path[0] ?? "form"), i.message])) };
  const v = parsed.data;

  let current: { id: string; email: string | null; email_source: string | null; verification_status: string } | null = null;
  if (v.contactId) {
    const { data } = await supabase.from("contacts").select("id, email, email_source, verification_status").eq("user_id", user.id).eq("id", v.contactId).maybeSingle();
    if (!data) return { error: "That contact no longer exists." };
    current = data;
  }
  const companyId = v.companyName ? await companyByName(session, v.companyName) : null;
  const emailChanged = (current?.email ?? null) !== (v.email ?? null);
  const row = {
    name: v.name,
    designation: v.designation ?? null,
    role: v.role ?? null,
    company_id: companyId,
    email: v.email ?? null,
    email_source: v.email ? (emailChanged ? "manual" : (current?.email_source ?? "manual")) : null,
    linkedin_url: v.linkedinUrl ?? null,
    notes: v.notes ?? null,
    // A changed address is unverified again unless you tick it.
    verification_status: v.email ? (v.verified ? "verified" : emailChanged ? "unverified" : current?.verification_status === "verified" ? "unverified" : (current?.verification_status ?? "unverified")) : "unverified",
  };

  if (current) {
    const { error } = await supabase.from("contacts").update(row).eq("user_id", user.id).eq("id", current.id);
    if (error?.code === UNIQUE_VIOLATION) return { error: "Another contact already has that email.", fieldErrors: { email: "Already used by another contact" } };
    if (error) return { error: `Could not save: ${error.message}` };
    await log(session, current.id, "contact.updated", { email_changed: emailChanged });
    refresh();
    return { ok: true, id: current.id };
  }
  const { data, error } = await supabase.from("contacts").insert({ user_id: user.id, source: "manual", ...row }).select("id").single();
  if (error?.code === UNIQUE_VIOLATION) return { error: "You already have a contact with that email.", fieldErrors: { email: "Already a contact" } };
  if (error) return { error: `Could not save: ${error.message}` };
  await log(session, data.id, "contact.created", { source: "manual" });
  redirect(`/contacts/${data.id}`);
}

export async function deleteContact(contactId: string): Promise<Result> {
  if (!id.safeParse(contactId).success) return { error: "Unknown contact." };
  const session = await requireUser();
  const { data, error } = await session.supabase.from("contacts").delete().eq("user_id", session.user.id).eq("id", contactId).select("name").maybeSingle();
  if (error) return { error: `Could not delete: ${error.message}` };
  if (!data) return { error: "That contact no longer exists." };
  await log(session, contactId, "contact.deleted", { name: data.name });
  redirect("/contacts");
}

/**
 * Saves the sender of an email as a contact. The address wrote to you, so it
 * is verified (source "gmail"). The company is the application's employer,
 * or its agency when the sender is the agency's.
 */
export async function saveSenderAsContact(mailId: string): Promise<Result> {
  if (!id.safeParse(mailId).success) return { error: "Unknown email." };
  const session = await requireUser();
  const { supabase, user } = session;
  const { data: mail } = await supabase
    .from("mail_messages")
    .select("id, from_email, from_name, match, application_id, contact_id, application:applications!mail_messages_application_owner_fk(company_id, agency_company_id)")
    .eq("user_id", user.id)
    .eq("id", mailId)
    .maybeSingle();
  if (!mail) return { error: "That email is no longer in JobFlow." };
  if (mail.contact_id) return { ok: true, id: mail.contact_id };
  const match = (mail.match ?? {}) as { contact?: { name?: string; email?: string; state?: string } | null };
  const suggested = match.contact;
  if (!suggested?.email || !suggested.name) return { error: "This sender isn't a person JobFlow can save." };

  const existing = await supabase.from("contacts").select("id").eq("user_id", user.id).ilike("email", suggested.email).maybeSingle();
  let contactId = existing.data?.id ?? null;
  if (!contactId) {
    const app = Array.isArray(mail.application) ? mail.application[0] : mail.application;
    let companyId: string | null = null;
    if (app) {
      const ids = [app.company_id, app.agency_company_id].filter((x): x is string => Boolean(x));
      const { data: companies } = ids.length ? await supabase.from("companies").select("id, domain, website").eq("user_id", user.id).in("id", ids) : { data: [] };
      const domain = suggested.email.split("@")[1];
      companyId = (companies ?? []).find((c) => [c.domain, c.website].some((d) => d && d.toLowerCase().includes(domain)))?.id ?? app.company_id ?? null;
    }
    const { data, error } = await supabase
      .from("contacts")
      .insert({ user_id: user.id, name: suggested.name, email: suggested.email, email_source: "gmail", source: "gmail", verification_status: "verified", company_id: companyId })
      .select("id")
      .single();
    if (error) return { error: `Could not save: ${error.message}` };
    contactId = data.id;
    await log(session, contactId, "contact.created", { source: "gmail", from_mail: mail.id }, mail.application_id);
  }
  await supabase
    .from("mail_messages")
    .update({ contact_id: contactId, match: { ...(mail.match as Record<string, Json>), contact: { ...suggested, state: "saved" } } })
    .eq("user_id", user.id)
    .eq("id", mail.id);
  refresh();
  return { ok: true, id: contactId };
}

export async function dismissSenderContact(mailId: string): Promise<Result> {
  if (!id.safeParse(mailId).success) return { error: "Unknown email." };
  const session = await requireUser();
  const { supabase, user } = session;
  const { data: mail } = await supabase.from("mail_messages").select("id, match").eq("user_id", user.id).eq("id", mailId).maybeSingle();
  if (!mail) return { error: "That email is no longer in JobFlow." };
  const match = (mail.match ?? {}) as Record<string, Json> & { contact?: Record<string, Json> | null };
  if (!match.contact) return { ok: true };
  await supabase.from("mail_messages").update({ match: { ...match, contact: { ...match.contact, state: "dismissed" } } }).eq("user_id", user.id).eq("id", mail.id);
  refresh();
  return { ok: true };
}

/** Saves an address written in a job posting. Unverified: the posting says it, nobody has answered from it. */
export async function savePostingContact(input: { jobId: string; email: string }): Promise<Result> {
  if (!id.safeParse(input.jobId).success) return { error: "Unknown job." };
  const session = await requireUser();
  const { supabase, user } = session;
  const { data: job } = await supabase.from("jobs").select("id, description, company_id, company_name").eq("user_id", user.id).eq("id", input.jobId).maybeSingle();
  if (!job) return { error: "That job no longer exists." };
  const found = postingEmails(job.description).find((e) => e.email === input.email.toLowerCase());
  if (!found) return { error: "That address isn't in the posting." };
  const existing = await supabase.from("contacts").select("id").eq("user_id", user.id).ilike("email", found.email).maybeSingle();
  if (existing.data) return { ok: true, id: existing.data.id };
  const companyId = job.company_id ?? (job.company_name ? await companyByName(session, job.company_name) : null);
  const name = found.generic ? `${job.company_name ?? "Company"} (${found.email.split("@")[0]}@)` : found.email.split("@")[0].replace(/[._-]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
  const { data, error } = await supabase
    .from("contacts")
    .insert({ user_id: user.id, name, email: found.email, email_source: "job_posting", source: "job_posting", verification_status: "unverified", company_id: companyId, notes: `From the posting: “${found.context}”`.slice(0, 4000) })
    .select("id")
    .single();
  if (error) return { error: `Could not save: ${error.message}` };
  await log(session, data.id, "contact.created", { source: "job_posting", job_id: job.id });
  refresh();
  return { ok: true, id: data.id };
}
