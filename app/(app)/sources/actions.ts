"use server";

import { refresh } from "next/cache";
import { z } from "zod";
import { requireUser } from "@/lib/auth";

/** What the owner may do to a board, and the status each action leads to. */
const ACTIONS = {
  approve: "active",
  resume: "active",
  pause: "paused",
  reject: "rejected",
} as const;

export async function setSourceStatus(sourceId: string, action: string) {
  const { supabase, user } = await requireUser();
  const parsed = z.object({ sourceId: z.uuid(), action: z.enum(Object.keys(ACTIONS) as [keyof typeof ACTIONS]) }).safeParse({ sourceId, action });
  if (!parsed.success) return { error: "Invalid request" };
  const status = ACTIONS[parsed.data.action];

  const { data: before, error: readError } = await supabase
    .from("source_configs")
    .select("status, board_key, name")
    .eq("id", parsed.data.sourceId)
    .eq("user_id", user.id)
    .maybeSingle();
  if (readError) return { error: readError.message };
  if (!before) return { error: "Source not found" };

  const { error } = await supabase
    .from("source_configs")
    // Approving or resuming makes it due now.
    .update({ status, ...(status === "active" ? { next_run_at: null } : {}) })
    .eq("id", parsed.data.sourceId)
    .eq("user_id", user.id);
  if (error) return { error: error.message };

  await supabase.from("activity_log").insert({
    user_id: user.id,
    entity_type: "source",
    entity_id: parsed.data.sourceId,
    action: `source.${parsed.data.action}`,
    details: { from: before.status, to: status, board_key: before.board_key, name: before.name },
  });
  refresh();
  return { ok: true };
}
