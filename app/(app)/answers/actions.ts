"use server";

import { refresh } from "next/cache";
import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { blocking, checkText, type Grounding } from "@/lib/materials/grounding";
import { logActivity, type ActionResult } from "@/lib/materials/log";
import { applicationContext, groundingInputs } from "@/lib/materials/queries";
import { answerTemplate, coverLetterDraft } from "@/lib/materials/templates";
import type { Json } from "@/lib/supabase/database.types";
import type { ServerSupabase } from "@/lib/supabase/server";

// Cover letters and answers. Drafts are built from templates and your
// library; every save and every approval re-runs the grounding check.
// Nothing here sends or submits anything.

const id = z.uuid();
const toJson = (v: unknown) => JSON.parse(JSON.stringify(v)) as Json;
const KIND_LABEL = { cover_letter: "Cover letter", answer: "Answer" } as const;

async function ownMaterial(supabase: ServerSupabase, userId: string, materialId: string) {
  const { data, error } = await supabase
    .from("application_materials")
    .select("id, application_id, kind, question, body, status, library_answer_id, application:applications!application_materials_application_owner_fk(job_id)")
    .eq("user_id", userId)
    .eq("id", materialId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) return null;
  const app = Array.isArray(data.application) ? data.application[0] : data.application;
  return { ...data, jobId: (app as { job_id: string } | null)?.job_id ?? null };
}

async function ground(supabase: ServerSupabase, userId: string, applicationId: string | null, text: string): Promise<Grounding> {
  const ctx = applicationId ? await applicationContext(supabase, userId, applicationId) : null;
  const { corpus } = await groundingInputs(supabase, userId, ctx?.context ?? null);
  return checkText(text, corpus);
}

/** A new cover letter draft for an application, from the template and your library. */
export async function draftCoverLetter(applicationId: string): Promise<ActionResult & { notes?: string[] }> {
  if (!id.safeParse(applicationId).success) return { error: "Unknown application." };
  const { supabase, user } = await requireUser();
  const ctx = await applicationContext(supabase, user.id, applicationId);
  if (!ctx) return { error: "That application no longer exists." };
  const { entries, profile, corpus } = await groundingInputs(supabase, user.id, ctx.context);
  const draft = coverLetterDraft({ entries, profile, job: ctx.job });
  const grounding = checkText(draft.body, corpus);
  const { data, error } = await supabase
    .from("application_materials")
    .insert({ user_id: user.id, application_id: applicationId, kind: "cover_letter", body: draft.body, origin: "template", template_key: "cover_letter", grounding: toJson(grounding) })
    .select("id")
    .single();
  if (error) return { error: `Could not draft: ${error.message}` };
  await logActivity(supabase, user.id, { entity: "material", entityId: data.id, action: "material.drafted", applicationId, jobId: ctx.jobId, details: { kind: "cover_letter", template: "cover_letter" } });
  refresh();
  return { ok: true, id: data.id, notes: draft.notes };
}

const addAnswerSchema = z.object({
  applicationId: z.uuid().nullable(),
  question: z.string().trim().max(1000).optional(),
  templateKey: z.string().max(60).optional(),
  libraryAnswerId: z.uuid().optional(),
});

/**
 * Adds an answer to an application (or, with no application, to the library):
 * copied from a library answer, drafted from a template, or blank.
 */
export async function addAnswer(input: z.input<typeof addAnswerSchema>): Promise<ActionResult & { notes?: string[] }> {
  const parsed = addAnswerSchema.safeParse(input);
  if (!parsed.success) return { error: "Check the question." };
  const { applicationId, templateKey, libraryAnswerId } = parsed.data;
  const { supabase, user } = await requireUser();
  const ctx = applicationId ? await applicationContext(supabase, user.id, applicationId) : null;
  if (applicationId && !ctx) return { error: "That application no longer exists." };

  let question = parsed.data.question ?? "";
  let body = "";
  let origin: "manual" | "template" | "library" = "manual";
  let notes: string[] = [];
  if (libraryAnswerId) {
    const lib = await ownMaterial(supabase, user.id, libraryAnswerId);
    if (!lib || lib.application_id !== null) return { error: "That library answer no longer exists." };
    question ||= lib.question ?? "";
    body = lib.body;
    origin = "library";
  } else if (templateKey) {
    const template = answerTemplate(templateKey);
    if (!template) return { error: "Unknown template." };
    const { entries, profile } = await groundingInputs(supabase, user.id);
    const draft = template.draft({ entries, profile, job: ctx?.job ?? null });
    question ||= template.question;
    body = draft.body;
    notes = draft.notes;
    origin = "template";
  }
  if (!question.trim()) return { error: "Write the question.", fieldErrors: { question: "Write the question" } };

  const grounding = await ground(supabase, user.id, applicationId, `${body}`);
  const { data, error } = await supabase
    .from("application_materials")
    .insert({
      user_id: user.id,
      application_id: applicationId,
      kind: "answer",
      question: question.trim(),
      body,
      origin,
      template_key: templateKey ?? null,
      library_answer_id: libraryAnswerId ?? null,
      grounding: toJson(grounding),
    })
    .select("id")
    .single();
  if (error) return { error: `Could not add: ${error.message}` };
  await logActivity(supabase, user.id, {
    entity: "material",
    entityId: data.id,
    action: applicationId ? "material.drafted" : "material.library_added",
    applicationId,
    jobId: ctx?.jobId ?? null,
    details: { kind: "answer", question: question.trim(), origin },
  });
  refresh();
  return { ok: true, id: data.id, notes };
}

const saveSchema = z.object({
  materialId: z.uuid(),
  question: z.preprocess((v) => (v == null ? undefined : v), z.string().trim().min(1, "Write the question").max(1000).optional()),
  body: z.string().max(20_000, "Keep it under 20,000 characters"),
});

/** Saves the text. Editing approved text makes it a draft again (the database enforces this). */
export async function saveMaterial(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  const parsed = saveSchema.safeParse({ materialId: formData.get("materialId"), question: formData.get("question"), body: formData.get("body") ?? "" });
  if (!parsed.success) return { error: "Check the highlighted fields.", fieldErrors: Object.fromEntries(parsed.error.issues.map((i) => [String(i.path[0]), i.message])) };
  const { supabase, user } = await requireUser();
  const current = await ownMaterial(supabase, user.id, parsed.data.materialId);
  if (!current) return { error: "That draft no longer exists." };
  const question = current.kind === "answer" ? (parsed.data.question ?? current.question) : null;
  const body = parsed.data.body.replace(/\r\n/g, "\n");
  if (body === current.body && question === current.question) return { ok: true };
  const grounding = await ground(supabase, user.id, current.application_id, body);
  const { data, error } = await supabase
    .from("application_materials")
    .update({ body, question, grounding: toJson(grounding) })
    .eq("user_id", user.id)
    .eq("id", current.id)
    .select("status")
    .single();
  if (error) return { error: `Could not save: ${error.message}` };
  await logActivity(supabase, user.id, {
    entity: "material",
    entityId: current.id,
    action: "material.updated",
    applicationId: current.application_id,
    jobId: current.jobId,
    details: { kind: current.kind, unapproved: current.status === "approved" && data.status === "draft" },
  });
  refresh();
  return { ok: true };
}

export async function approveMaterial(input: { materialId: string; override?: boolean }): Promise<ActionResult & { issues?: string[] }> {
  if (!id.safeParse(input.materialId).success) return { error: "Unknown draft." };
  const { supabase, user } = await requireUser();
  const current = await ownMaterial(supabase, user.id, input.materialId);
  if (!current) return { error: "That draft no longer exists." };
  if (!current.body.trim()) return { error: "There's nothing to approve yet." };
  const grounding = await ground(supabase, user.id, current.application_id, current.body);
  const blocks = blocking(grounding);
  if (blocks.length && !input.override) {
    await supabase.from("application_materials").update({ grounding: toJson(grounding) }).eq("user_id", user.id).eq("id", current.id);
    refresh();
    return { error: `${blocks.length} thing${blocks.length === 1 ? "" : "s"} to check before approving.`, issues: blocks.map((b) => b.message) };
  }
  const { error } = await supabase
    .from("application_materials")
    .update({ status: "approved", approved_at: new Date().toISOString(), grounding: toJson(grounding) })
    .eq("user_id", user.id)
    .eq("id", current.id);
  if (error) return { error: `Could not approve: ${error.message}` };
  await logActivity(supabase, user.id, {
    entity: "material",
    entityId: current.id,
    action: "material.approved",
    applicationId: current.application_id,
    jobId: current.jobId,
    details: { kind: current.kind, question: current.question, overridden: toJson(blocks.map((b) => ({ kind: b.kind, text: b.text, message: b.message }))) },
  });
  refresh();
  return { ok: true };
}

export async function unapproveMaterial(materialId: string): Promise<ActionResult> {
  if (!id.safeParse(materialId).success) return { error: "Unknown draft." };
  const { supabase, user } = await requireUser();
  const current = await ownMaterial(supabase, user.id, materialId);
  if (!current) return { error: "That draft no longer exists." };
  const { error } = await supabase.from("application_materials").update({ status: "draft", approved_at: null }).eq("user_id", user.id).eq("id", materialId);
  if (error) return { error: error.message };
  await logActivity(supabase, user.id, { entity: "material", entityId: materialId, action: "material.unapproved", applicationId: current.application_id, jobId: current.jobId, details: { kind: current.kind } });
  refresh();
  return { ok: true };
}

export async function deleteMaterial(materialId: string): Promise<ActionResult> {
  if (!id.safeParse(materialId).success) return { error: "Unknown draft." };
  const { supabase, user } = await requireUser();
  const current = await ownMaterial(supabase, user.id, materialId);
  if (!current) return { error: "That draft no longer exists." };
  const { error } = await supabase.from("application_materials").delete().eq("user_id", user.id).eq("id", materialId);
  if (error) return { error: `Could not delete: ${error.message}` };
  await logActivity(supabase, user.id, {
    entity: "material",
    entityId: materialId,
    action: "material.deleted",
    applicationId: current.application_id,
    jobId: current.jobId,
    details: { kind: current.kind, question: current.question, label: KIND_LABEL[current.kind as keyof typeof KIND_LABEL] ?? current.kind },
  });
  refresh();
  return { ok: true };
}

/** Copies an application's answer into the library, as a draft to reuse. */
export async function saveAnswerToLibrary(materialId: string): Promise<ActionResult> {
  if (!id.safeParse(materialId).success) return { error: "Unknown answer." };
  const { supabase, user } = await requireUser();
  const current = await ownMaterial(supabase, user.id, materialId);
  if (!current || current.kind !== "answer" || !current.application_id) return { error: "Only an application's answers can be saved to the library." };
  const grounding = await ground(supabase, user.id, null, current.body);
  const { data, error } = await supabase
    .from("application_materials")
    .insert({ user_id: user.id, application_id: null, kind: "answer", question: current.question, body: current.body, origin: "manual", grounding: toJson(grounding) })
    .select("id")
    .single();
  if (error) return { error: `Could not save: ${error.message}` };
  await logActivity(supabase, user.id, { entity: "material", entityId: data.id, action: "material.library_added", details: { question: current.question, from_application: current.application_id } });
  refresh();
  return { ok: true, id: data.id };
}
