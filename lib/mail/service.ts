import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database, Json } from "@/lib/supabase/database.types";
import { firstOf } from "@/lib/jobs/queries";
import { classifyMail, snippetOf, type MailKind } from "./classify";
import {
  ATS_MAIL_DOMAINS,
  baseDomain,
  contactFromSender,
  domainOf,
  FREEMAIL_DOMAINS,
  matchMail,
  parseAddress,
  suggestedStatus,
  websiteDomain,
  type MailCandidate,
  type OutreachThread,
} from "./match";

// The Gmail side of 5D, run for the owner by the bearer-authenticated
// /api/mail/* endpoints. Every query passes the owner's id explicitly (the
// admin client bypasses RLS). Nothing here changes an application's status or
// sends anything: emails become records with a suggestion that waits for you.

type Db = SupabaseClient<Database>;

export type InboundMail = { id: string; threadId: string; from: string; subject: string; date: string; text: string };

type Company = { id: string; name: string; domain: string | null; website: string | null } | null;

/** Everything matching needs, loaded once per call. */
export async function loadMailIndex(db: Db, owner: string) {
  const [apps, contacts, threads, outreach] = await Promise.all([
    db
      .from("applications")
      .select(
        "id, company_id, agency_company_id, status:application_statuses(system_key, is_closed), job:jobs!applications_job_id_fkey(title, company_name), employer:companies!applications_company_id_fkey(id, name, domain, website), agency:companies!applications_agency_owner_fk(id, name, domain, website), recruiter:contacts!applications_recruiter_owner_fk(email)",
      )
      .eq("user_id", owner),
    db.from("contacts").select("id, email, company_id").eq("user_id", owner).not("email", "is", null),
    db.from("mail_messages").select("gmail_thread_id, application_id").eq("user_id", owner).not("application_id", "is", null),
    db.from("outreach").select("id, gmail_thread_id, application_id, contact_id, to_email").eq("user_id", owner),
  ]);
  for (const r of [apps, contacts, threads, outreach]) if (r.error) throw new Error(r.error.message);

  const contactsByCompany = new Map<string, { id: string; email: string }[]>();
  for (const c of contacts.data ?? []) {
    if (!c.company_id || !c.email) continue;
    contactsByCompany.set(c.company_id, [...(contactsByCompany.get(c.company_id) ?? []), { id: c.id, email: c.email.toLowerCase() }]);
  }
  const statusOf = new Map<string, { system_key: string | null; is_closed: boolean }>();
  const candidates: MailCandidate[] = (apps.data ?? []).map((a) => {
    const job = firstOf(a.job);
    const employer = firstOf(a.employer) as Company;
    const agency = firstOf(a.agency) as Company;
    const status = firstOf(a.status);
    statusOf.set(a.id, { system_key: status?.system_key ?? null, is_closed: status?.is_closed ?? false });
    const companies = [employer, agency].filter((c): c is NonNullable<Company> => Boolean(c));
    const emails = new Set<string>();
    const recruiter = firstOf(a.recruiter)?.email;
    if (recruiter) emails.add(recruiter.toLowerCase());
    for (const c of companies) for (const k of contactsByCompany.get(c.id) ?? []) emails.add(k.email);
    return {
      applicationId: a.id,
      jobTitle: job?.title ?? "",
      names: [...new Set([...companies.map((c) => c.name), job?.company_name ?? ""].filter(Boolean))],
      domains: [...new Set(companies.flatMap((c) => [websiteDomain(c.domain), websiteDomain(c.website)]).filter((d): d is string => Boolean(d)))],
      contactEmails: [...emails],
      threadIds: (threads.data ?? []).filter((t) => t.application_id === a.id).map((t) => t.gmail_thread_id),
      closed: status?.is_closed ?? false,
    };
  });
  const outreachThreads: OutreachThread[] = (outreach.data ?? [])
    .filter((o) => o.gmail_thread_id || o.to_email)
    .map((o) => ({ outreachId: o.id, threadId: o.gmail_thread_id ?? "", applicationId: o.application_id, contactId: o.contact_id, toEmail: o.to_email?.toLowerCase() ?? null }));
  const contactByEmail = new Map((contacts.data ?? []).filter((c) => c.email).map((c) => [c.email!.toLowerCase(), c.id]));
  return { candidates, outreach: outreachThreads, statusOf, contactByEmail };
}

/**
 * What the Apps Script should forward: addresses and domains JobFlow knows,
 * ATS senders, and company names to look for in subjects. Everything else in
 * the mailbox stays in Gmail.
 */
export async function mailWatchlist(db: Db, owner: string) {
  const index = await loadMailIndex(db, owner);
  const addresses = new Set<string>();
  const domains = new Set<string>(ATS_MAIL_DOMAINS.map((d) => baseDomain(d)));
  const names = new Set<string>();
  for (const c of index.candidates) {
    if (c.closed) continue;
    c.contactEmails.forEach((e) => addresses.add(e));
    c.domains.forEach((d) => domains.add(d));
    c.names.filter((n) => n.trim().length >= 3).forEach((n) => names.add(n.trim()));
  }
  for (const o of index.outreach) if (o.toEmail) addresses.add(o.toEmail);
  for (const e of addresses) {
    const d = baseDomain(domainOf(e));
    if (!FREEMAIL_DOMAINS.has(d)) domains.add(d);
  }
  return {
    addresses: [...addresses].sort(),
    domains: [...domains].sort(),
    names: [...names].sort((a, b) => a.localeCompare(b)),
    threads: [...new Set([...index.outreach.map((o) => o.threadId), ...index.candidates.flatMap((c) => c.threadIds)].filter(Boolean))],
  };
}

export type InboundReport = {
  dryRun: boolean;
  messages: {
    id: string;
    subject: string;
    kind: MailKind;
    matched: boolean;
    by: string | null;
    applicationId: string | null;
    suggestion: string | null;
    stored: "inserted" | "duplicate" | "skipped" | null;
    reason?: string;
  }[];
};

/**
 * Reads forwarded emails. A matched email is stored with a snippet (never the
 * whole email), its kind and, when it would move the application forward, a
 * pending suggestion. Unmatched emails are not stored at all.
 */
export async function processInbound(db: Db, owner: string, mails: InboundMail[], { dryRun }: { dryRun: boolean }): Promise<InboundReport> {
  const index = await loadMailIndex(db, owner);
  const { data: known, error } = await db
    .from("mail_messages")
    .select("gmail_message_id")
    .eq("user_id", owner)
    .in(
      "gmail_message_id",
      mails.map((m) => m.id),
    );
  if (error) throw new Error(error.message);
  const seen = new Set((known ?? []).map((k) => k.gmail_message_id));
  const report: InboundReport = { dryRun, messages: [] };

  for (const mail of mails) {
    const from = parseAddress(mail.from);
    const base = { id: mail.id, subject: mail.subject.slice(0, 200) };
    if (!from) {
      report.messages.push({ ...base, kind: "other", matched: false, by: null, applicationId: null, suggestion: null, stored: "skipped", reason: "No sender address" });
      continue;
    }
    const match = matchMail({ fromEmail: from.email, threadId: mail.threadId, subject: mail.subject, text: mail.text }, index.candidates, index.outreach);
    const reading = classifyMail({ subject: mail.subject, text: mail.text });
    const kind: MailKind = match.by === "outreach" && reading.kind === "other" ? "reply" : reading.kind;
    const matched = Boolean(match.applicationId || match.outreachId || match.candidates.length);
    const status = match.applicationId ? index.statusOf.get(match.applicationId) : undefined;
    const suggestion = status ? suggestedStatus(kind, status) : null;
    const row = { ...base, kind, matched, by: match.by, applicationId: match.applicationId, suggestion };
    if (!matched) {
      report.messages.push({ ...row, stored: "skipped", reason: "Not about any application or outreach you have" });
      continue;
    }
    if (seen.has(mail.id)) {
      report.messages.push({ ...row, stored: "duplicate" });
      continue;
    }
    if (dryRun) {
      report.messages.push({ ...row, stored: null });
      continue;
    }

    const contactId = index.contactByEmail.get(from.email) ?? null;
    const newContact = contactId ? null : contactFromSender(from);
    const receivedAt = Number.isNaN(Date.parse(mail.date)) ? new Date().toISOString() : new Date(mail.date).toISOString();
    const details: Json = {
      by: match.by,
      reasons: match.reasons,
      candidates: match.candidates,
      quote: reading.quote,
      contact: newContact ? { name: newContact.name, email: newContact.email, state: "pending" } : null,
    };
    const { data: inserted, error: insertError } = await db
      .from("mail_messages")
      .insert({
        user_id: owner,
        gmail_message_id: mail.id,
        gmail_thread_id: mail.threadId,
        from_email: from.email,
        from_name: from.name?.slice(0, 200) ?? null,
        subject: mail.subject.slice(0, 1000),
        snippet: snippetOf(mail.text),
        received_at: receivedAt,
        kind,
        application_id: match.applicationId,
        outreach_id: match.outreachId,
        contact_id: contactId,
        match: details,
        suggested_status_key: suggestion,
        suggestion_state: suggestion ? "pending" : "none",
      })
      .select("id")
      .single();
    if (insertError?.code === "23505") {
      report.messages.push({ ...row, stored: "duplicate" });
      continue;
    }
    if (insertError) throw new Error(insertError.message);
    seen.add(mail.id);
    await db.from("activity_log").insert({
      user_id: owner,
      entity_type: "mail",
      entity_id: inserted.id,
      application_id: match.applicationId,
      action: "mail.received",
      details: { kind, from: from.email, subject: mail.subject.slice(0, 200), suggestion, by: match.by },
    });
    // Later mail in the same thread links by thread.
    if (match.applicationId) {
      const cand = index.candidates.find((c) => c.applicationId === match.applicationId);
      if (cand && !cand.threadIds.includes(mail.threadId)) cand.threadIds.push(mail.threadId);
    }
    report.messages.push({ ...row, stored: "inserted" });
  }
  return report;
}

// --- Gmail drafts ------------------------------------------------------------------

/**
 * Outreach waiting for a Gmail draft (approved, requested, not made yet) and
 * drafts already made whose fate the script should check (still a draft,
 * sent, or deleted).
 */
export async function draftWork(db: Db, owner: string) {
  const [queue, tracked] = await Promise.all([
    db
      .from("outreach")
      .select("id, to_email, subject, body, gmail_thread_id")
      .eq("user_id", owner)
      .eq("status", "approved")
      .eq("channel", "email")
      .not("draft_requested_at", "is", null)
      .is("gmail_draft_id", null)
      .limit(20),
    db
      .from("outreach")
      .select("id, gmail_draft_id, gmail_thread_id, gmail_draft_created_at")
      .eq("user_id", owner)
      .eq("status", "approved")
      .not("gmail_draft_id", "is", null)
      .limit(100),
  ]);
  if (queue.error || tracked.error) throw new Error((queue.error ?? tracked.error)!.message);
  return {
    create: (queue.data ?? [])
      .filter((o) => o.to_email || o.gmail_thread_id)
      .map((o) => ({ outreachId: o.id, to: o.to_email, subject: o.subject ?? "", body: o.body, threadId: o.gmail_thread_id })),
    track: (tracked.data ?? []).map((o) => ({ outreachId: o.id, draftId: o.gmail_draft_id!, threadId: o.gmail_thread_id, createdAt: o.gmail_draft_created_at })),
  };
}

export type DraftResult =
  | { outreachId: string; state: "created"; draftId: string; threadId: string }
  | { outreachId: string; state: "sent"; threadId: string; sentAt: string }
  | { outreachId: string; state: "gone" }
  | { outreachId: string; state: "failed"; error: string };

/**
 * Records what the script did or saw. "sent" means you sent the draft from
 * Gmail yourself: the outreach is marked sent and a follow-up is scheduled
 * (both logged). "gone" means the draft was deleted unsent: the outreach goes
 * back to approved with no draft, so you can ask again.
 */
export async function recordDraftResults(db: Db, owner: string, results: DraftResult[], followUpDays: number) {
  const done: { outreachId: string; state: string; ok: boolean }[] = [];
  for (const r of results) {
    const { data: current, error } = await db
      .from("outreach")
      .select("id, status, application_id, contact_id, subject, gmail_draft_id")
      .eq("user_id", owner)
      .eq("id", r.outreachId)
      .maybeSingle();
    if (error || !current) {
      done.push({ outreachId: r.outreachId, state: r.state, ok: false });
      continue;
    }
    let update: Database["public"]["Tables"]["outreach"]["Update"] | null = null;
    let action = "";
    if (r.state === "created" && current.status === "approved" && !current.gmail_draft_id) {
      update = { gmail_draft_id: r.draftId, gmail_thread_id: r.threadId, gmail_draft_created_at: new Date().toISOString() };
      action = "outreach.gmail_draft_created";
    } else if (r.state === "sent" && current.status === "approved") {
      update = { status: "sent", sent_at: new Date(r.sentAt).toISOString(), gmail_thread_id: r.threadId };
      action = "outreach.sent";
    } else if (r.state === "gone" && current.status === "approved") {
      update = { gmail_draft_id: null, gmail_draft_created_at: null, draft_requested_at: null };
      action = "outreach.gmail_draft_deleted";
    } else if (r.state === "failed") {
      update = { draft_requested_at: null };
      action = "outreach.gmail_draft_failed";
    }
    if (!update) {
      done.push({ outreachId: r.outreachId, state: r.state, ok: true });
      continue;
    }
    const { error: updateError } = await db.from("outreach").update(update).eq("user_id", owner).eq("id", current.id);
    if (updateError) {
      done.push({ outreachId: r.outreachId, state: r.state, ok: false });
      continue;
    }
    await db.from("activity_log").insert({
      user_id: owner,
      entity_type: "outreach",
      entity_id: current.id,
      application_id: current.application_id,
      action,
      details: { subject: current.subject, via: "gmail", automatic: true, ...(r.state === "failed" ? { error: r.error.slice(0, 300) } : {}) },
    });
    if (r.state === "sent" && followUpDays > 0) {
      const due = new Date(Date.parse(r.sentAt) + followUpDays * 86_400_000).toISOString();
      await db.from("follow_up_reminders").insert({
        user_id: owner,
        application_id: current.application_id,
        outreach_id: current.id,
        kind: "outreach_follow_up",
        title: `Follow up: ${current.subject ?? "your email"}`.slice(0, 200),
        due_at: due,
        note: `Scheduled automatically ${followUpDays} days after you sent it. Done or remove it any time.`,
      });
    }
    done.push({ outreachId: r.outreachId, state: r.state, ok: true });
  }
  return done;
}
