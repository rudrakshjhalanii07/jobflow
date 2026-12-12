import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { ListSkeleton } from "@/components/loading";
import { NewOutreach } from "@/components/outreach/new-outreach";
import { EmptyState, PageBody, PageHeader, SectionTitle } from "@/components/page";
import { requireOnboardedUser } from "@/lib/auth";
import { absoluteDate } from "@/lib/format";
import { firstOf } from "@/lib/jobs/queries";
import { listContacts, listOutreach, type OutreachRow } from "@/lib/outreach/queries";
import { OUTREACH_KIND_LABELS, type OutreachKind } from "@/lib/outreach/schema";

export const metadata: Metadata = { title: "Outreach" };

const GROUPS = [
  { key: "draft", title: "Drafts", hint: "Approve a draft once every placeholder is written." },
  { key: "approved", title: "Ready to send", hint: "Copy it, open it in Gmail drafts, then mark it sent." },
  { key: "sent", title: "Waiting for a reply", hint: "A follow-up is scheduled for each; a reply in Gmail shows under Email updates." },
  { key: "replied", title: "Replied", hint: null },
  { key: "cancelled", title: "Cancelled", hint: null },
] as const;

function stateLine(o: OutreachRow, tz: string | null): string {
  if (o.status === "approved" && o.gmail_draft_id) return "In your Gmail drafts";
  if (o.status === "approved" && o.draft_requested_at) return "Gmail draft requested";
  if (o.status === "sent" && o.sent_at) return `Sent ${absoluteDate(o.sent_at, tz)}`;
  if (o.status === "replied" && o.replied_at) return `Replied ${absoluteDate(o.replied_at, tz)}`;
  return `Updated ${absoluteDate(o.updated_at, tz)}`;
}

async function OutreachList() {
  const { supabase, user, profile } = await requireOnboardedUser();
  const [rows, contacts] = await Promise.all([listOutreach(supabase, user.id), listContacts(supabase, user.id)]);
  const tz = profile.timezone;
  return (
    <div className="space-y-12">
      <section aria-labelledby="new" className="space-y-3">
        <h2 id="new" className="text-lg">
          New message
        </h2>
        <p className="max-w-2xl text-sm text-muted-foreground">
          Drafts quote your experience library and leave [[placeholders]] for what only you can say. For a message about a job, start it from the application, so it
          knows the role.
        </p>
        <NewOutreach contacts={contacts.map((c) => ({ id: c.id, label: [c.name, firstOf(c.company)?.name].filter(Boolean).join(" · ") }))} />
      </section>

      {rows.length === 0 ? (
        <EmptyState title="No outreach yet">
          Write to recruiters, founders and hiring managers from here, a contact or an application. JobFlow never sends anything: you copy the text or get a Gmail
          draft, and send it yourself.
        </EmptyState>
      ) : (
        GROUPS.map((g) => {
          const items = rows.filter((r) => r.status === g.key);
          if (!items.length) return null;
          return (
            <section key={g.key} aria-labelledby={`group-${g.key}`}>
              <SectionTitle aside={<span className="tabular">{items.length}</span>}>
                <span id={`group-${g.key}`}>{g.title}</span>
              </SectionTitle>
              {g.hint && <p className="-mt-2 mb-3 text-sm text-muted-foreground">{g.hint}</p>}
              <ul className="divide-y divide-border border-y border-border">
                {items.map((o) => {
                  const contact = firstOf(o.contact);
                  const job = firstOf(firstOf(o.application)?.job ?? null);
                  return (
                    <li key={o.id} className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1 py-3">
                      <div className="min-w-0">
                        <Link href={`/outreach/${o.id}`} className="font-medium hover:underline hover:underline-offset-4">
                          {o.subject || OUTREACH_KIND_LABELS[o.kind as OutreachKind] || o.kind}
                        </Link>
                        <p className="truncate text-sm text-muted-foreground">
                          {[OUTREACH_KIND_LABELS[o.kind as OutreachKind], contact?.name ? `to ${contact.name}` : o.to_email, job && `${job.title} · ${job.company_name}`]
                            .filter(Boolean)
                            .join(" · ")}
                        </p>
                      </div>
                      <span className="text-sm text-muted-foreground">{stateLine(o, tz)}</span>
                    </li>
                  );
                })}
              </ul>
            </section>
          );
        })
      )}
    </div>
  );
}

export default function OutreachPage() {
  return (
    <>
      <PageHeader title="Outreach" description="Messages to recruiters, founders and hiring managers. Nothing is sent automatically." />
      <PageBody>
        <Suspense fallback={<ListSkeleton />}>
          <OutreachList />
        </Suspense>
      </PageBody>
    </>
  );
}
