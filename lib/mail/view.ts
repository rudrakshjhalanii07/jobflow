import "server-only";
import type { MailView } from "@/components/mail/mail-list";
import { firstOf } from "@/lib/jobs/queries";
import { absoluteDate } from "@/lib/format";
import type { MailRow } from "@/lib/outreach/queries";
import { MAIL_KINDS, type MailKind } from "./classify";

type Job = { title: string; company_name: string } | null;
const appLabel = (job: Job, status?: string | null) => [job?.title, job?.company_name].filter(Boolean).join(" · ") + (status ? ` (${status})` : "");

/** Rows from listMail → what MailList shows. `labels` maps stage keys to your stage names. */
export function mailViews(
  rows: MailRow[],
  { labels, timeZone, choices }: { labels: Map<string, string>; timeZone: string | null; choices: Map<string, string> },
): MailView[] {
  return rows.map((r) => {
    const match = (r.match ?? {}) as { reasons?: string[]; candidates?: string[]; quote?: string | null; contact?: { name: string; email: string; state: string } | null };
    const app = firstOf(r.application);
    const status = firstOf(app?.status);
    return {
      id: r.id,
      kind: (MAIL_KINDS as readonly string[]).includes(r.kind) ? (r.kind as MailKind) : "other",
      from: r.from_email,
      fromName: r.from_name,
      subject: r.subject,
      snippet: r.snippet,
      when: absoluteDate(r.received_at, timeZone) ?? "",
      quote: match.quote ?? null,
      reasons: match.reasons ?? [],
      application: app ? { id: app.id, label: appLabel(firstOf(app.job) as Job, status?.label) } : null,
      candidates: (match.candidates ?? []).filter((c) => choices.has(c)).map((c) => ({ id: c, label: choices.get(c)! })),
      suggestion: r.suggested_status_key ? { key: r.suggested_status_key, label: labels.get(r.suggested_status_key) ?? r.suggested_status_key, state: r.suggestion_state } : null,
      contact: match.contact ?? null,
      contactId: r.contact_id,
    };
  });
}

/** Application choices as id → label. */
export function choiceMap(rows: { id: string; job: unknown; status: unknown }[]): Map<string, string> {
  return new Map(
    rows.map((a) => {
      const status = firstOf(a.status as { label: string } | { label: string }[] | null);
      return [a.id, appLabel(firstOf(a.job as Job | Job[]) as Job, status?.label)];
    }),
  );
}
