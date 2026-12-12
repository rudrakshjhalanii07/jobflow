import "server-only";
import type { ServerSupabase } from "@/lib/supabase/server";
import type { Json } from "@/lib/supabase/database.types";

/** Appends to activity_log. Failures are reported, never thrown: the change itself already happened. */
export async function logActivity(
  supabase: ServerSupabase,
  userId: string,
  entry: { entity: "experience" | "resume" | "material"; entityId: string | null; action: string; applicationId?: string | null; jobId?: string | null; details?: Record<string, Json> },
) {
  const { error } = await supabase.from("activity_log").insert({
    user_id: userId,
    entity_type: entry.entity,
    entity_id: entry.entityId,
    application_id: entry.applicationId ?? null,
    job_id: entry.jobId ?? null,
    action: entry.action,
    details: entry.details ?? {},
  });
  if (error) console.error("[materials] activity log failed", entry.action, error.message);
}

export type ActionResult = { ok?: boolean; error?: string; fieldErrors?: Record<string, string>; id?: string };
