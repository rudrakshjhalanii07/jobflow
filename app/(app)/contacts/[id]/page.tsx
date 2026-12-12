import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { ArrowLeft, ArrowUpRight } from "lucide-react";
import { ContactForm } from "@/components/contacts/contact-form";
import { MailList } from "@/components/mail/mail-list";
import { NewOutreach } from "@/components/outreach/new-outreach";
import { PageBody } from "@/components/page";
import { Skeleton } from "@/components/ui/skeleton";
import { requireOnboardedUser } from "@/lib/auth";
import { listStatuses } from "@/lib/applications/queries";
import { absoluteDate } from "@/lib/format";
import { firstOf } from "@/lib/jobs/queries";
import { mailViews } from "@/lib/mail/view";
import { getContact } from "@/lib/outreach/queries";
import { linkedinSearchUrl, OUTREACH_KIND_LABELS, OUTREACH_STATUS_LABELS, type OutreachKind, type OutreachStatus } from "@/lib/outreach/schema";

export const metadata: Metadata = { title: "Contact" };

async function Detail({ params }: PageProps<"/contacts/[id]">) {
  const { id } = await params;
  const { supabase, user, profile } = await requireOnboardedUser();
  const [c, statuses] = await Promise.all([getContact(supabase, user.id, id), listStatuses(supabase, user.id)]);
  if (!c) notFound();
  const company = firstOf(c.company);
  const labels = new Map(statuses.filter((s) => s.system_key).map((s) => [s.system_key!, s.label]));
  const tz = profile.timezone;

  return (
    <>
      <header className="border-b border-border px-5 pt-8 pb-6 lg:px-10 lg:pt-10">
        <Link href="/contacts" className="mb-6 inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground">
          <ArrowLeft className="size-4" /> Contacts
        </Link>
        <h1 className="text-3xl leading-tight">{c.name}</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          {[c.designation, company?.name].filter(Boolean).join(" · ")}
          {c.linkedin_url ? (
            <a href={c.linkedin_url} target="_blank" rel="noopener noreferrer" className="ml-3 inline-flex items-center gap-1 underline underline-offset-4">
              LinkedIn <ArrowUpRight className="size-3" />
            </a>
          ) : (
            company && (
              <a href={linkedinSearchUrl(company.name, c.name)} target="_blank" rel="noopener noreferrer" className="ml-3 inline-flex items-center gap-1 underline underline-offset-4">
                Find on LinkedIn <ArrowUpRight className="size-3" />
              </a>
            )
          )}
        </p>
      </header>
      <PageBody className="grid gap-12 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="min-w-0 space-y-12">
          <section aria-labelledby="outreach" className="space-y-4">
            <h2 id="outreach" className="text-xl">
              Outreach
            </h2>
            <NewOutreach contactId={c.id} />
            {c.outreach.length > 0 && (
              <ul className="divide-y divide-border border-y border-border text-sm">
                {c.outreach.map((o) => (
                  <li key={o.id} className="flex justify-between gap-4 py-3">
                    <Link href={`/outreach/${o.id}`} className="font-medium hover:underline hover:underline-offset-4">
                      {o.subject || OUTREACH_KIND_LABELS[o.kind as OutreachKind]}
                    </Link>
                    <span className="shrink-0 text-muted-foreground">
                      {OUTREACH_STATUS_LABELS[o.status as OutreachStatus]} · {absoluteDate(o.updated_at, tz)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>
          {c.mail.length > 0 && (
            <section aria-labelledby="mail" className="space-y-3">
              <h2 id="mail" className="text-xl">
                Emails from {c.name.split(" ")[0]}
              </h2>
              <MailList items={mailViews(c.mail.map((m) => ({ ...m, application: null })), { labels, timeZone: tz, choices: new Map() })} showApplication={false} />
            </section>
          )}
          <section aria-labelledby="edit" className="max-w-3xl space-y-4">
            <h2 id="edit" className="text-xl">
              Details
            </h2>
            <ContactForm
              values={{
                id: c.id,
                name: c.name,
                designation: c.designation ?? "",
                role: c.role ?? "",
                companyName: company?.name ?? "",
                email: c.email ?? "",
                linkedinUrl: c.linkedin_url ?? "",
                notes: c.notes ?? "",
                verified: c.verification_status === "verified",
                emailSource: c.email_source,
              }}
            />
          </section>
        </div>
        <aside className="space-y-3 text-sm">
          <h2 className="text-lg">Applications</h2>
          {c.applications.length ? (
            <ul className="space-y-2">
              {c.applications.map((a) => {
                const job = firstOf(a.job);
                return (
                  <li key={a.id}>
                    <Link href={`/applications/${a.id}`} className="underline underline-offset-4">
                      {job?.title} · {job?.company_name}
                    </Link>
                    <span className="text-muted-foreground"> ({firstOf(a.status)?.label})</span>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="text-muted-foreground">Not the recruiter on any application.</p>
          )}
          <p className="pt-4 text-xs text-muted-foreground">
            Email {c.verification_status === "verified" ? "verified" : "not verified"}
            {c.email_source && ` · from ${c.email_source.replace("_", " ")}`}
          </p>
        </aside>
      </PageBody>
    </>
  );
}

export default function ContactPage(props: PageProps<"/contacts/[id]">) {
  return (
    <Suspense
      fallback={
        <div className="space-y-4 px-5 py-10 lg:px-10" role="status" aria-label="Loading">
          <Skeleton className="h-9 w-1/2" />
          <Skeleton className="mt-10 h-60 w-full max-w-3xl" />
        </div>
      }
    >
      <Detail {...props} />
    </Suspense>
  );
}
