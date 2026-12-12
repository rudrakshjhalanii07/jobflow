"use server";

import { refresh } from "next/cache";
import { z } from "zod";
import { moveApplication, type MoveResult } from "@/app/(app)/applications/actions";
import { requireUser } from "@/lib/auth";
import { suggestedStatus } from "@/lib/mail/match";
import type { MailKind } from "@/lib/mail/classify";
import type { Json } from "@/lib/supabase/database.types";

// What you decide about emails JobFlow read. A suggested move happens only
// here, on your click, through the same move as the board (duplicate check
// at Applied, automatic follow-ups, status history). Every query filters on
// user_id on top of RLS.

type Session = Awaited<ReturnType<typeof requireUser>>;
type Result = { ok?: boolean; error?: string };

const id = z.uuid();

async function log({ supabase, user }: Session, mailId: string, applicationId: string | null, action: string, details: Record<string, Json> = {}) {
  const { error } = await supabase.from("activity_log").insert({ user_id: user.id, entity_type: "mail", entity_id: mailId, application_id: applicationId, action, details });
  if (error) console.error("[mail] activity log failed", action, error.message);
}

async function ownMail({ supabase, user }: Session, mailId: string) {
  const { data, error } = await supabase
    .from("mail_messages")
    .select("id, kind, subject, from_email, application_id, suggested_status_key, suggestion_state, match")
    .eq("user_id", user.id)
    .eq("id", mailId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return data;
}

/**
 * Moves the application to the stage the email suggests. When the server
 * warns about a possible duplicate at Applied, nothing is decided yet and the
 * warning comes back (accept again with confirmDuplicate).
 */
export async function acceptMailSuggestion(mailId: string, confirmDuplicate = false): Promise<MoveResult> {
  if (!id.safeParse(mailId).success) return { error: "Unknown email." };
  const session = await requireUser();
  const { supabase, user } = session;
  const mail = await ownMail(session, mailId);
  if (!mail) return { error: "That email is no longer in JobFlow." };
  if (mail.suggestion_state !== "pending" || !mail.suggested_status_key || !mail.application_id) return { error: "There's nothing to accept on this email." };
  const { data: status } = await supabase
    .from("application_statuses")
    .select("id, label")
    .eq("user_id", user.id)
    .eq("system_key", mail.suggested_status_key)
    .maybeSingle();
  if (!status) return { error: "That stage isn't in your pipeline." };

  const moved = await moveApplication(mail.application_id, status.id, confirmDuplicate);
  if (moved.error || moved.duplicates?.length) return moved;
  const { error } = await supabase
    .from("mail_messages")
    .update({ suggestion_state: "accepted", decided_at: new Date().toISOString() })
    .eq("user_id", user.id)
    .eq("id", mail.id);
  if (error) return { error: error.message };
  await log(session, mail.id, mail.application_id, "mail.suggestion_accepted", { to: status.label, kind: mail.kind, subject: mail.subject.slice(0, 200) });
  refresh();
  return { ok: true };
}

export async function dismissMailSuggestion(mailId: string): Promise<Result> {
  if (!id.safeParse(mailId).success) return { error: "Unknown email." };
  const session = await requireUser();
  const mail = await ownMail(session, mailId);
  if (!mail) return { error: "That email is no longer in JobFlow." };
  if (mail.suggestion_state !== "pending") return { ok: true };
  const { error } = await session.supabase
    .from("mail_messages")
    .update({ suggestion_state: "dismissed", decided_at: new Date().toISOString() })
    .eq("user_id", session.user.id)
    .eq("id", mail.id);
  if (error) return { error: error.message };
  await log(session, mail.id, mail.application_id, "mail.suggestion_dismissed", { suggested: mail.suggested_status_key, subject: mail.subject.slice(0, 200) });
  refresh();
  return { ok: true };
}

/**
 * For an email JobFlow couldn't place (two applications fit, or none): you
 * say which application it's about. A suggestion follows from its reading.
 */
export async function linkMailToApplication(mailId: string, applicationId: string): Promise<Result> {
  if (!id.safeParse(mailId).success || !id.safeParse(applicationId).success) return { error: "Choose an application." };
  const session = await requireUser();
  const { supabase, user } = session;
  const mail = await ownMail(session, mailId);
  if (!mail) return { error: "That email is no longer in JobFlow." };
  const { data: app } = await supabase
    .from("applications")
    .select("id, status:application_statuses(system_key, is_closed)")
    .eq("user_id", user.id)
    .eq("id", applicationId)
    .maybeSingle();
  if (!app) return { error: "That application no longer exists." };
  const status = Array.isArray(app.status) ? app.status[0] : app.status;
  const suggestion = status ? suggestedStatus(mail.kind as MailKind, status) : null;
  const match = (mail.match ?? {}) as Record<string, Json>;
  const { error } = await supabase
    .from("mail_messages")
    .update({
      application_id: app.id,
      suggested_status_key: suggestion,
      suggestion_state: suggestion ? "pending" : "none",
      decided_at: null,
      match: { ...match, by: "you", candidates: [], reasons: ["You chose the application"] },
    })
    .eq("user_id", user.id)
    .eq("id", mail.id);
  if (error) return { error: error.message };
  await log(session, mail.id, app.id, "mail.linked", { subject: mail.subject.slice(0, 200), suggestion });
  refresh();
  return { ok: true };
}
