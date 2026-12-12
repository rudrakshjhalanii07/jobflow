"use server";

import { randomUUID } from "node:crypto";
import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { splitList } from "@/lib/materials/experience";
import { blocking, type Grounding } from "@/lib/materials/grounding";
import { logActivity, type ActionResult } from "@/lib/materials/log";
import { applicationContext, groundingInputs } from "@/lib/materials/queries";
import { checkResume, defaultContent, parseResumeContent, resumeContentSchema, tailorContent, type ResumeContent } from "@/lib/materials/resume";
import type { Json } from "@/lib/supabase/database.types";
import type { ServerSupabase } from "@/lib/supabase/server";

const BUCKET = "resumes";
const MAX_PDF_BYTES = 4 * 1024 * 1024;
const id = z.uuid();
const toJson = (v: unknown) => JSON.parse(JSON.stringify(v)) as NonNullable<Json>;

async function ownResume(supabase: ServerSupabase, userId: string, resumeId: string) {
  const { data, error } = await supabase
    .from("resumes")
    .select("id, kind, name, content, file_path, status, application_id, application:applications!resumes_application_owner_fk(job_id)")
    .eq("user_id", userId)
    .eq("id", resumeId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return data;
}

/** Grounding for a résumé, against the library and, for a tailored one, its job. */
async function groundResume(supabase: ServerSupabase, userId: string, content: ResumeContent, applicationId: string | null): Promise<Grounding> {
  const ctx = applicationId ? await applicationContext(supabase, userId, applicationId) : null;
  const { entries, corpus } = await groundingInputs(supabase, userId, ctx?.context ?? null);
  return checkResume(content, entries, corpus);
}

export async function createBaseResume(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  const { supabase, user } = await requireUser();
  const name = z.string().trim().min(1, "Name it").max(120).safeParse(formData.get("name"));
  if (!name.success) return { error: "Name the résumé.", fieldErrors: { name: name.error.issues[0].message } };
  const { entries, profile, corpus } = await groundingInputs(supabase, user.id);
  const content = defaultContent(entries, profile);
  const grounding = checkResume(content, entries, corpus);
  const { data, error } = await supabase
    .from("resumes")
    .insert({ user_id: user.id, kind: "base", name: name.data, content: toJson(content), grounding: toJson(grounding) })
    .select("id")
    .single();
  if (error) return { error: `Could not create: ${error.message}` };
  await logActivity(supabase, user.id, { entity: "resume", entityId: data.id, action: "resume.created", details: { name: name.data, kind: "base" } });
  redirect(`/resumes/${data.id}`);
}

/**
 * Saves a résumé's selection. Entries come as checkboxes named "entries"
 * (in display order); each entry's highlights as "highlights.<entry id>",
 * whose values are the highlight text itself, so what's saved is a quote.
 */
export async function saveResume(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  const { supabase, user } = await requireUser();
  const resumeId = id.safeParse(formData.get("resumeId"));
  if (!resumeId.success) return { error: "Unknown résumé." };
  const current = await ownResume(supabase, user.id, resumeId.data);
  if (!current) return { error: "That résumé no longer exists." };

  const name = z.string().trim().min(1, "Name it").max(120).safeParse(formData.get("name"));
  if (!name.success) return { error: "Check the highlighted fields.", fieldErrors: { name: name.error.issues[0].message } };
  const entryIds = formData.getAll("entries").map(String).filter((v) => id.safeParse(v).success);
  const parsed = resumeContentSchema.safeParse({
    headline: String(formData.get("headline") ?? "").trim() || null,
    summary: String(formData.get("summary") ?? "").trim() || null,
    entries: [...new Set(entryIds)].map((entryId) => ({ entryId, highlights: formData.getAll(`highlights.${entryId}`).map(String) })),
    technologies: splitList(String(formData.get("technologies") ?? "")),
  });
  if (!parsed.success) return { error: "Check the highlighted fields.", fieldErrors: Object.fromEntries(parsed.error.issues.map((i) => [String(i.path[0]), i.message])) };

  const grounding = await groundResume(supabase, user.id, parsed.data, current.application_id);
  const { error } = await supabase
    .from("resumes")
    .update({ name: name.data, content: toJson(parsed.data), grounding: toJson(grounding) })
    .eq("user_id", user.id)
    .eq("id", current.id);
  if (error) return { error: `Could not save: ${error.message}` };
  const job = (current.application as { job_id: string } | null)?.job_id ?? null;
  await logActivity(supabase, user.id, { entity: "resume", entityId: current.id, action: "resume.updated", applicationId: current.application_id, jobId: job, details: { name: name.data } });
  refresh();
  return { ok: true };
}

/** Uploads (or replaces) the PDF you send with this résumé, into your private folder. */
export async function uploadResumeFile(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  const { supabase, user } = await requireUser();
  const resumeId = id.safeParse(formData.get("resumeId"));
  if (!resumeId.success) return { error: "Unknown résumé." };
  const file = formData.get("file");
  if (!(file instanceof File) || file.size === 0) return { error: "Choose a PDF.", fieldErrors: { file: "Choose a PDF" } };
  if (file.size > MAX_PDF_BYTES) return { error: "That file is over 4 MB.", fieldErrors: { file: "Up to 4 MB" } };
  const bytes = new Uint8Array(await file.arrayBuffer());
  const isPdf = bytes.length > 4 && bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46; // %PDF
  if (!isPdf) return { error: "That isn't a PDF.", fieldErrors: { file: "PDF files only" } };

  const current = await ownResume(supabase, user.id, resumeId.data);
  if (!current) return { error: "That résumé no longer exists." };
  const path = `${user.id}/${current.id}/${randomUUID()}.pdf`;
  const { error: uploadError } = await supabase.storage.from(BUCKET).upload(path, bytes, { contentType: "application/pdf", upsert: false });
  if (uploadError) return { error: `Could not upload: ${uploadError.message}` };

  const fileName = file.name.replace(/[^\w .()-]/g, "_").slice(0, 255) || "resume.pdf";
  const { error } = await supabase
    .from("resumes")
    .update({ file_path: path, file_name: fileName, file_size: file.size, file_uploaded_at: new Date().toISOString() })
    .eq("user_id", user.id)
    .eq("id", current.id);
  if (error) {
    await supabase.storage.from(BUCKET).remove([path]);
    return { error: `Could not save: ${error.message}` };
  }
  if (current.file_path) await supabase.storage.from(BUCKET).remove([current.file_path]);
  await logActivity(supabase, user.id, { entity: "resume", entityId: current.id, action: "resume.file_uploaded", applicationId: current.application_id, details: { file_name: fileName, size: file.size, replaced: Boolean(current.file_path) } });
  refresh();
  return { ok: true };
}

export async function removeResumeFile(resumeId: string): Promise<ActionResult> {
  if (!id.safeParse(resumeId).success) return { error: "Unknown résumé." };
  const { supabase, user } = await requireUser();
  const current = await ownResume(supabase, user.id, resumeId);
  if (!current?.file_path) return { error: "There's no file to remove." };
  const { error } = await supabase.from("resumes").update({ file_path: null, file_name: null, file_size: null, file_uploaded_at: null }).eq("user_id", user.id).eq("id", resumeId);
  if (error) return { error: `Could not remove: ${error.message}` };
  const { error: storageError } = await supabase.storage.from(BUCKET).remove([current.file_path]);
  if (storageError) console.error("[resumes] file removal failed", storageError.message);
  await logActivity(supabase, user.id, { entity: "resume", entityId: resumeId, action: "resume.file_removed", applicationId: current.application_id });
  refresh();
  return { ok: true };
}

/**
 * Approves a résumé after checking it again, now. With problems the check
 * can't trace, it's approved only when you say so ("Approve anyway"), and
 * what was overridden is logged.
 */
export async function approveResume(input: { resumeId: string; override?: boolean }): Promise<ActionResult & { issues?: string[] }> {
  if (!id.safeParse(input.resumeId).success) return { error: "Unknown résumé." };
  const { supabase, user } = await requireUser();
  const current = await ownResume(supabase, user.id, input.resumeId);
  if (!current) return { error: "That résumé no longer exists." };
  const grounding = await groundResume(supabase, user.id, parseResumeContent(current.content), current.application_id);
  const blocks = blocking(grounding);
  if (blocks.length && !input.override) {
    await supabase.from("resumes").update({ grounding: toJson(grounding) }).eq("user_id", user.id).eq("id", current.id);
    refresh();
    return { error: `${blocks.length} thing${blocks.length === 1 ? "" : "s"} to check before approving.`, issues: blocks.map((b) => b.message) };
  }
  const { error } = await supabase
    .from("resumes")
    .update({ status: "approved", approved_at: new Date().toISOString(), grounding: toJson(grounding) })
    .eq("user_id", user.id)
    .eq("id", current.id);
  if (error) return { error: `Could not approve: ${error.message}` };
  await logActivity(supabase, user.id, {
    entity: "resume",
    entityId: current.id,
    action: "resume.approved",
    applicationId: current.application_id,
    details: { name: current.name, overridden: toJson(blocks.map((b) => ({ kind: b.kind, text: b.text, message: b.message }))) },
  });
  refresh();
  return { ok: true };
}

export async function unapproveResume(resumeId: string): Promise<ActionResult> {
  if (!id.safeParse(resumeId).success) return { error: "Unknown résumé." };
  const { supabase, user } = await requireUser();
  const { data, error } = await supabase.from("resumes").update({ status: "draft", approved_at: null }).eq("user_id", user.id).eq("id", resumeId).select("application_id").maybeSingle();
  if (error) return { error: error.message };
  if (!data) return { error: "That résumé no longer exists." };
  await logActivity(supabase, user.id, { entity: "resume", entityId: resumeId, action: "resume.unapproved", applicationId: data.application_id });
  refresh();
  return { ok: true };
}

export async function deleteResume(resumeId: string): Promise<ActionResult> {
  if (!id.safeParse(resumeId).success) return { error: "Unknown résumé." };
  const { supabase, user } = await requireUser();
  const current = await ownResume(supabase, user.id, resumeId);
  if (!current) return { error: "That résumé no longer exists." };
  const { error } = await supabase.from("resumes").delete().eq("user_id", user.id).eq("id", resumeId);
  if (error) return { error: `Could not delete: ${error.message}` };
  if (current.file_path) {
    const { error: storageError } = await supabase.storage.from(BUCKET).remove([current.file_path]);
    if (storageError) console.error("[resumes] file removal failed", storageError.message);
  }
  await logActivity(supabase, user.id, { entity: "resume", entityId: resumeId, action: "resume.deleted", applicationId: current.application_id, details: { name: current.name, kind: current.kind } });
  redirect("/resumes");
}

/**
 * A tailored copy of a base résumé for one application: reordered toward the
 * job's technologies, never added to. Becomes the application's résumé.
 */
export async function tailorResume(input: { applicationId: string; baseResumeId: string }): Promise<ActionResult> {
  if (!id.safeParse(input.applicationId).success || !id.safeParse(input.baseResumeId).success) return { error: "Choose a base résumé." };
  const { supabase, user } = await requireUser();
  const [ctx, base] = await Promise.all([applicationContext(supabase, user.id, input.applicationId), ownResume(supabase, user.id, input.baseResumeId)]);
  if (!ctx) return { error: "That application no longer exists." };
  if (!base || base.kind !== "base") return { error: "That base résumé no longer exists." };
  const { entries, corpus } = await groundingInputs(supabase, user.id, ctx.context);
  const { content, gaps } = tailorContent(parseResumeContent(base.content), entries, ctx.job.technologies);
  const grounding = checkResume(content, entries, corpus);
  const where = ctx.job.employerDisclosed ? (ctx.job.employerName ?? ctx.job.companyName) : ctx.job.agencyName;
  const name = `${base.name} – ${where ?? ctx.job.title}`.slice(0, 120);
  const { data, error } = await supabase
    .from("resumes")
    .insert({ user_id: user.id, kind: "tailored", name, base_resume_id: base.id, application_id: ctx.applicationId, content: toJson(content), grounding: toJson(grounding) })
    .select("id")
    .single();
  if (error) return { error: `Could not tailor: ${error.message}` };
  const { error: linkError } = await supabase.from("applications").update({ resume_id: data.id }).eq("user_id", user.id).eq("id", ctx.applicationId);
  if (linkError) console.error("[resumes] linking the tailored résumé failed", linkError.message);
  await logActivity(supabase, user.id, {
    entity: "resume",
    entityId: data.id,
    action: "resume.tailored",
    applicationId: ctx.applicationId,
    jobId: ctx.jobId,
    details: { name, base: base.name, gaps },
  });
  refresh();
  return { ok: true, id: data.id };
}

/** Which résumé this application uses (or none). */
export async function setApplicationResume(input: { applicationId: string; resumeId: string | null }): Promise<ActionResult> {
  if (!id.safeParse(input.applicationId).success || (input.resumeId !== null && !id.safeParse(input.resumeId).success)) return { error: "Unknown résumé." };
  const { supabase, user } = await requireUser();
  const { data, error } = await supabase
    .from("applications")
    .update({ resume_id: input.resumeId })
    .eq("user_id", user.id)
    .eq("id", input.applicationId)
    .select("job_id, resume:resumes!applications_resume_owner_fk(name)")
    .maybeSingle();
  if (error) return { error: `Could not save: ${error.message}` };
  if (!data) return { error: "That application no longer exists." };
  const resume = Array.isArray(data.resume) ? data.resume[0] : data.resume;
  await logActivity(supabase, user.id, {
    entity: "resume",
    entityId: input.resumeId,
    action: "application.resume_set",
    applicationId: input.applicationId,
    jobId: data.job_id,
    details: { name: resume?.name ?? null },
  });
  refresh();
  return { ok: true };
}
