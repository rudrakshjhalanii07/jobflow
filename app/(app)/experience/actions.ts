"use server";

import { refresh } from "next/cache";
import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { experienceEntrySchema } from "@/lib/materials/experience";
import { logActivity, type ActionResult } from "@/lib/materials/log";

function fieldErrors(error: z.ZodError): Record<string, string> {
  return Object.fromEntries(error.issues.map((i) => [String(i.path[0] ?? "form"), i.message]));
}

/** Adds an entry, or saves one (when the form carries its id). */
export async function saveExperienceEntry(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  const { supabase, user } = await requireUser();
  const parsed = experienceEntrySchema.safeParse(Object.fromEntries(["id", "kind", "title", "organization", "location", "startDate", "endDate", "isCurrent", "summary", "highlights", "technologies", "url"].map((k) => [k, formData.get(k) ?? undefined])));
  if (!parsed.success) return { error: "Check the highlighted fields.", fieldErrors: fieldErrors(parsed.error) };
  const v = parsed.data;
  const row = {
    kind: v.kind,
    title: v.title,
    organization: v.organization,
    location: v.location,
    start_date: v.startDate,
    end_date: v.isCurrent ? null : v.endDate,
    is_current: v.isCurrent,
    summary: v.summary,
    highlights: v.highlights,
    technologies: v.technologies,
    url: v.url,
  };

  if (v.id) {
    const { data, error } = await supabase.from("experience_entries").update(row).eq("user_id", user.id).eq("id", v.id).select("id").maybeSingle();
    if (error) return { error: `Could not save: ${error.message}` };
    if (!data) return { error: "That entry no longer exists." };
    await logActivity(supabase, user.id, { entity: "experience", entityId: v.id, action: "experience.updated", details: { kind: v.kind, title: v.title } });
    refresh();
    return { ok: true, id: v.id };
  }

  const { data: last } = await supabase.from("experience_entries").select("position").eq("user_id", user.id).order("position", { ascending: false }).limit(1).maybeSingle();
  const { data, error } = await supabase
    .from("experience_entries")
    .insert({ ...row, user_id: user.id, position: (last?.position ?? 0) + 10 })
    .select("id")
    .single();
  if (error) return { error: `Could not add: ${error.message}` };
  await logActivity(supabase, user.id, { entity: "experience", entityId: data.id, action: "experience.created", details: { kind: v.kind, title: v.title } });
  refresh();
  return { ok: true, id: data.id };
}

/**
 * Deletes an entry. Résumés that quoted it keep their text but fail their
 * check until you remove it from them (they never silently change).
 */
export async function deleteExperienceEntry(id: string): Promise<ActionResult> {
  if (!z.uuid().safeParse(id).success) return { error: "Unknown entry." };
  const { supabase, user } = await requireUser();
  const { data, error } = await supabase.from("experience_entries").delete().eq("user_id", user.id).eq("id", id).select("kind, title").maybeSingle();
  if (error) return { error: `Could not delete: ${error.message}` };
  if (!data) return { error: "That entry no longer exists." };
  await logActivity(supabase, user.id, { entity: "experience", entityId: id, action: "experience.deleted", details: { kind: data.kind, title: data.title } });
  refresh();
  return { ok: true };
}
