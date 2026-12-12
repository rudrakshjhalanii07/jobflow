import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { ContactForm } from "@/components/contacts/contact-form";
import { ListSkeleton } from "@/components/loading";
import { MailList } from "@/components/mail/mail-list";
import { EmptyState, PageBody, PageHeader, SectionTitle } from "@/components/page";
import { Input } from "@/components/ui/input";
import { requireOnboardedUser } from "@/lib/auth";
import { listStatuses } from "@/lib/applications/queries";
import { firstOf } from "@/lib/jobs/queries";
import { mailViews } from "@/lib/mail/view";
import { listContacts, listMail } from "@/lib/outreach/queries";
import { CONTACT_ROLE_LABELS, type ContactRole } from "@/lib/outreach/schema";

export const metadata: Metadata = { title: "Contacts" };

const SOURCE_LABELS: Record<string, string> = { manual: "Added by you", gmail: "Wrote to you", job_posting: "In a job posting", application: "Recruiter on an application" };

async function Contacts({ searchParams }: PageProps<"/contacts">) {
  const sp = await searchParams;
  const q = typeof sp.q === "string" ? sp.q : "";
  const { supabase, user, profile } = await requireOnboardedUser();
  const [contacts, mail, statuses] = await Promise.all([listContacts(supabase, user.id, q), listMail(supabase, user.id, { limit: 100 }), listStatuses(supabase, user.id)]);
  const labels = new Map(statuses.filter((s) => s.system_key).map((s) => [s.system_key!, s.label]));
  // People who wrote to you about an application, not saved yet.
  const suggested = mailViews(
    mail.filter((m) => !m.contact_id && (m.match as { contact?: { state?: string } | null })?.contact?.state === "pending"),
    { labels, timeZone: profile.timezone, choices: new Map() },
  ).map((v) => ({ ...v, suggestion: null }));

  return (
    <div className="space-y-12">
      {suggested.length > 0 && (
        <section aria-labelledby="suggested">
          <SectionTitle aside={<span className="tabular">{suggested.length}</span>}>
            <span id="suggested">People who wrote to you</span>
          </SectionTitle>
          <MailList items={suggested} />
        </section>
      )}

      <section aria-labelledby="all">
        <SectionTitle aside={<span className="tabular">{contacts.length}</span>}>
          <span id="all">Contacts</span>
        </SectionTitle>
        <form className="mb-4 max-w-sm" role="search">
          <Input name="q" defaultValue={q} placeholder="Search name, email or title" aria-label="Search contacts" className="bg-card" />
        </form>
        {contacts.length === 0 ? (
          <EmptyState title={q ? "No contact matches" : "No contacts yet"}>
            Add people below, save a recruiter on an application, save an address from a job posting, or save someone who wrote to you about an application.
          </EmptyState>
        ) : (
          <ul className="divide-y divide-border border-y border-border">
            {contacts.map((c) => {
              const company = firstOf(c.company);
              return (
                <li key={c.id} className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1 py-3">
                  <div className="min-w-0">
                    <Link href={`/contacts/${c.id}`} className="font-medium hover:underline hover:underline-offset-4">
                      {c.name}
                    </Link>
                    <p className="truncate text-sm text-muted-foreground">
                      {[c.designation ?? (c.role ? CONTACT_ROLE_LABELS[c.role as ContactRole] : null), company?.name].filter(Boolean).join(" · ") || "No company"}
                    </p>
                  </div>
                  <p className="text-sm text-muted-foreground">
                    {c.email ? (
                      <>
                        {c.email}
                        <span className={c.verification_status === "verified" ? "text-brand-ink" : undefined}> · {c.verification_status === "verified" ? "verified" : "unverified"}</span>
                      </>
                    ) : (
                      "No email"
                    )}
                    {c.source && ` · ${SOURCE_LABELS[c.source] ?? c.source}`}
                  </p>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <section aria-labelledby="add" className="max-w-3xl space-y-4">
        <h2 id="add" className="text-xl">
          Add a contact
        </h2>
        <ContactForm />
      </section>
    </div>
  );
}

export default function ContactsPage(props: PageProps<"/contacts">) {
  return (
    <>
      <PageHeader
        title="Contacts"
        description="Founders, engineering managers and recruiters, each with where they came from. An email counts as verified only when you say so or when it wrote to you."
      />
      <PageBody>
        <Suspense fallback={<ListSkeleton />}>
          <Contacts {...props} />
        </Suspense>
      </PageBody>
    </>
  );
}
