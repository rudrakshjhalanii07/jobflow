import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { ArrowLeft } from "lucide-react";
import { MailList } from "@/components/mail/mail-list";
import { OutreachEditor } from "@/components/outreach/outreach-editor";
import { PageBody } from "@/components/page";
import { Skeleton } from "@/components/ui/skeleton";
import { requireOnboardedUser } from "@/lib/auth";
import { listStatuses } from "@/lib/applications/queries";
import { absoluteDate } from "@/lib/format";
import { firstOf } from "@/lib/jobs/queries";
import { parseGrounding } from "@/lib/materials/grounding";
import { mailViews } from "@/lib/mail/view";
import { getOutreach } from "@/lib/outreach/queries";
import { OUTREACH_KIND_LABELS, OUTREACH_STATUS_LABELS, type OutreachKind, type OutreachStatus } from "@/lib/outreach/schema";

export const metadata: Metadata = { title: "Outreach" };

const ACTIONS: Record<string, string> = {
  "outreach.drafted": "Drafted from a template",
  "outreach.updated": "Edited",
  "outreach.approved": "Approved",
  "outreach.unapproved": "Back to draft",
  "outreach.gmail_draft_requested": "Gmail draft requested",
  "outreach.gmail_draft_cancelled": "Gmail draft request cancelled",
  "outreach.gmail_draft_created": "Gmail draft created",
  "outreach.gmail_draft_deleted": "Gmail draft deleted unsent",
  "outreach.gmail_draft_failed": "Gmail draft couldn't be created",
  "outreach.sent": "Sent",
  "outreach.replied": "Marked replied",
  "outreach.cancelled": "Cancelled",
};

async function Detail({ params, searchParams }: PageProps<"/outreach/[id]">) {
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  const { supabase, user, profile } = await requireOnboardedUser();
  const [o, statuses] = await Promise.all([getOutreach(supabase, user.id, id), listStatuses(supabase, user.id)]);
  if (!o) notFound();
  const contact = firstOf(o.contact);
  const app = firstOf(o.application);
  const job = firstOf(app?.job ?? null);
  const tz = profile.timezone;
  const labels = new Map(statuses.filter((s) => s.system_key).map((s) => [s.system_key!, s.label]));
  const kind = o.kind as OutreachKind;

  return (
    <>
      <header className="border-b border-border px-5 pt-8 pb-6 lg:px-10 lg:pt-10">
        <Link href="/outreach" className="mb-6 inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground">
          <ArrowLeft className="size-4" /> Outreach
        </Link>
        {sp.new === "1" && (
          <p role="status" className="mb-5 rounded-md bg-brand-wash px-3 py-2 text-sm text-brand-ink">
            Draft created from a template. Write the [[placeholders]], save, then approve.
          </p>
        )}
        <p className="text-sm text-muted-foreground">
          {OUTREACH_KIND_LABELS[kind] ?? o.kind} · {OUTREACH_STATUS_LABELS[o.status as OutreachStatus] ?? o.status}
        </p>
        <h1 className="mt-1 text-3xl leading-tight">{o.subject || (contact ? `Message to ${contact.name}` : "Message")}</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          {contact && (
            <>
              To{" "}
              <Link href={`/contacts/${contact.id}`} className="underline underline-offset-4">
                {contact.name}
              </Link>
            </>
          )}
          {contact && app && " · "}
          {app && job && (
            <Link href={`/applications/${app.id}`} className="underline underline-offset-4">
              {job.title} · {job.company_name}
            </Link>
          )}
        </p>
      </header>
      <PageBody className="grid gap-12 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <section className="min-w-0">
          <OutreachEditor
            o={{
              id: o.id,
              kind,
              channel: o.channel === "linkedin" ? "linkedin" : "email",
              status: o.status,
              subject: o.subject,
              body: o.body,
              toEmail: o.to_email,
              threadId: o.gmail_thread_id,
              draftRequestedAt: o.draft_requested_at,
              gmailDraftId: o.gmail_draft_id,
              grounding: parseGrounding(o.grounding),
              contactLinkedin: contact?.linkedin_url ?? null,
            }}
          />
        </section>
        <aside className="space-y-10 text-sm">
          {o.mail.length > 0 && (
            <section aria-labelledby="replies" className="space-y-3">
              <h2 id="replies" className="text-lg">
                Emails in this thread
              </h2>
              <MailList items={mailViews(o.mail.map((m) => ({ ...m, application: null })), { labels, timeZone: tz, choices: new Map() })} showApplication={false} />
            </section>
          )}
          <section aria-labelledby="history" className="space-y-3">
            <h2 id="history" className="text-lg">
              History
            </h2>
            <ol className="space-y-2">
              {o.history.map((h) => (
                <li key={h.id} className="flex justify-between gap-3">
                  <span>{ACTIONS[h.action] ?? h.action}</span>
                  <time dateTime={h.created_at} className="shrink-0 text-muted-foreground">
                    {absoluteDate(h.created_at, tz)}
                  </time>
                </li>
              ))}
            </ol>
          </section>
        </aside>
      </PageBody>
    </>
  );
}

export default function OutreachDetailPage(props: PageProps<"/outreach/[id]">) {
  return (
    <Suspense
      fallback={
        <div className="space-y-4 px-5 py-10 lg:px-10" role="status" aria-label="Loading">
          <Skeleton className="h-9 w-2/3" />
          <Skeleton className="mt-10 h-60 w-full max-w-3xl" />
        </div>
      }
    >
      <Detail {...props} />
    </Suspense>
  );
}
