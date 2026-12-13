import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { ArrowLeft, ArrowUpRight } from "lucide-react";
import { CompanyForm } from "@/components/companies/company-form";
import { RelevanceMark } from "@/components/jobs/relevance";
import { PageBody, SectionTitle } from "@/components/page";
import { Skeleton } from "@/components/ui/skeleton";
import { requireOnboardedUser } from "@/lib/auth";
import { getCompany } from "@/lib/companies/queries";
import { isOneOf, JOB_SOURCES, SOURCE_LABELS } from "@/lib/domain";
import { absoluteDate, formatDay, workplaceUnlessInLocation } from "@/lib/format";
import { effectiveRelevance, firstOf } from "@/lib/jobs/queries";
import { CONTACT_ROLE_LABELS, OUTREACH_KIND_LABELS, OUTREACH_STATUS_LABELS, type ContactRole, type OutreachKind, type OutreachStatus } from "@/lib/outreach/schema";

export const metadata: Metadata = { title: "Company" };

const MAIL_KIND: Record<string, string> = {
  received: "Received",
  rejection: "Rejection",
  interview: "Interview",
  assessment: "Assessment",
  offer: "Offer",
  reply: "Reply",
  other: "Email",
};

const Empty = ({ children }: { children: React.ReactNode }) => <p className="text-sm text-muted-foreground">{children}</p>;

async function Detail({ params }: PageProps<"/companies/[id]">) {
  const { id } = await params;
  const { supabase, user, profile } = await requireOnboardedUser();
  const c = await getCompany(supabase, user.id, id);
  if (!c) notFound();
  const tz = profile.timezone;
  const openJobs = c.jobs.filter((j) => !j.closed_at);
  const closedJobs = c.jobs.filter((j) => j.closed_at);
  const appTitle = new Map([...c.applications, ...c.agencyApplications].map((a) => [a.id, firstOf(a.job)?.title ?? "Application"]));

  const appRow = (a: (typeof c.applications)[number], employer?: string | null) => {
    const job = firstOf(a.job);
    const status = firstOf(a.status);
    return (
      <li key={a.id} className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1 py-3">
        <span className="min-w-0">
          <Link href={`/applications/${a.id}`} className="font-medium hover:underline hover:underline-offset-4">
            {job?.title ?? "Application"}
          </Link>
          {employer !== undefined && (
            <span className="block text-sm text-muted-foreground">{employer ? `For ${employer}` : a.employer_disclosed ? `Posted as ${job?.company_name}` : "Client not disclosed"}</span>
          )}
        </span>
        <span className="text-sm text-muted-foreground">
          {status?.label}
          {a.applied_at && ` · applied ${formatDay(a.applied_at)}`}
        </span>
      </li>
    );
  };

  return (
    <>
      <header className="border-b border-border px-5 pt-8 pb-6 lg:px-10 lg:pt-10">
        <Link href="/companies" className="mb-6 inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground">
          <ArrowLeft className="size-4" /> Companies
        </Link>
        <h1 className="text-3xl leading-tight sm:text-4xl">{c.name}</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          {[c.industry, c.location, c.employee_range && `${c.employee_range} people`, c.funding_stage].filter(Boolean).join(" · ")}
          {c.website && (
            <a href={c.website} target="_blank" rel="noopener noreferrer" className="ml-3 inline-flex items-center gap-1 underline underline-offset-4">
              {c.domain ?? "Website"} <ArrowUpRight className="size-3" />
            </a>
          )}
        </p>
      </header>

      <PageBody className="grid gap-12 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="min-w-0 space-y-12">
          <section aria-labelledby="applications">
            <SectionTitle aside={<span className="tabular">{c.applications.length}</span>}>
              <span id="applications">Your applications</span>
            </SectionTitle>
            {c.applications.length ? (
              <ul className="divide-y divide-border border-y border-border">{c.applications.map((a) => appRow(a))}</ul>
            ) : (
              <Empty>None here as the employer.</Empty>
            )}
          </section>

          {c.agencyApplications.length > 0 && (
            <section aria-labelledby="agency">
              <SectionTitle aside={<span className="tabular">{c.agencyApplications.length}</span>}>
                <span id="agency">As the recruiting agency</span>
              </SectionTitle>
              <p className="mb-3 text-sm text-muted-foreground">Applications {c.name} handles for an employer. They count for the employer, not for {c.name}.</p>
              <ul className="divide-y divide-border border-y border-border">
                {c.agencyApplications.map((a) => appRow(a, firstOf(a.employer)?.name ?? null))}
              </ul>
            </section>
          )}

          <section aria-labelledby="jobs">
            <SectionTitle aside={<span className="tabular">{openJobs.length} open</span>}>
              <span id="jobs">Jobs</span>
            </SectionTitle>
            {c.jobs.length === 0 ? (
              <Empty>No jobs recorded.</Empty>
            ) : (
              <ul className="divide-y divide-border border-y border-border">
                {[...openJobs, ...closedJobs].map((j) => (
                  <li key={j.id}>
                    <Link href={`/jobs/${j.id}`} className="grid gap-1 py-3 hover:bg-muted/40 sm:grid-cols-[1fr_auto] sm:items-center sm:gap-6 sm:px-2">
                      <span className="min-w-0">
                        <span className={j.closed_at ? "block truncate text-muted-foreground" : "block truncate font-medium"}>{j.title}</span>
                        <span className="block truncate text-sm text-muted-foreground">
                          {[j.location, workplaceUnlessInLocation(j.workplace_type, j.location), isOneOf(JOB_SOURCES, j.source) ? SOURCE_LABELS[j.source] : j.source]
                            .filter(Boolean)
                            .join(" · ")}
                        </span>
                      </span>
                      <span className="flex items-center gap-4 text-xs text-muted-foreground">
                        {j.closed_at ? "Closed" : <RelevanceMark relevance={effectiveRelevance(j)} />}
                        {j.triage_status === "shortlisted" && "Shortlisted"}
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section aria-labelledby="emails">
            <SectionTitle aside={<span className="tabular">{c.mail.length}</span>}>
              <span id="emails">Emails</span>
            </SectionTitle>
            {c.mail.length === 0 ? (
              <Empty>No emails matched to its applications or people yet.</Empty>
            ) : (
              <ul className="divide-y divide-border border-y border-border text-sm">
                {c.mail.map((m) => (
                  <li key={m.id} className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1 py-3">
                    <span className="min-w-0">
                      <span className="mr-2 inline-flex h-5 items-center rounded bg-muted px-1.5 text-xs text-muted-foreground">{MAIL_KIND[m.kind] ?? m.kind}</span>
                      <span className="font-medium">{m.subject || "(no subject)"}</span>
                      <span className="block text-muted-foreground">
                        {m.from_name ?? m.from_email}
                        {m.application_id && (
                          <>
                            {" · "}
                            <Link href={`/applications/${m.application_id}`} className="underline underline-offset-4">
                              {appTitle.get(m.application_id) ?? "Application"}
                            </Link>
                          </>
                        )}
                      </span>
                    </span>
                    <time dateTime={m.received_at} className="text-muted-foreground">
                      {absoluteDate(m.received_at, tz)}
                    </time>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>

        <aside className="space-y-10 text-sm">
          <section aria-labelledby="people" className="space-y-3">
            <h2 id="people" className="text-lg">
              People
            </h2>
            {c.contacts.length === 0 ? (
              <Empty>
                No contacts.{" "}
                <Link href="/contacts" className="underline underline-offset-4">
                  Add one
                </Link>{" "}
                with {c.name} as the company.
              </Empty>
            ) : (
              <ul className="space-y-2">
                {c.contacts.map((p) => (
                  <li key={p.id}>
                    <Link href={`/contacts/${p.id}`} className="font-medium hover:underline hover:underline-offset-4">
                      {p.name}
                    </Link>
                    <span className="block text-muted-foreground">
                      {[p.designation ?? (p.role ? CONTACT_ROLE_LABELS[p.role as ContactRole] : null), p.email && `${p.email}${p.verification_status === "verified" ? " (verified)" : ""}`]
                        .filter(Boolean)
                        .join(" · ") || "No details"}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>

          {c.outreach.length > 0 && (
            <section aria-labelledby="outreach" className="space-y-3">
              <h2 id="outreach" className="text-lg">
                Outreach
              </h2>
              <ul className="space-y-2">
                {c.outreach.map((o) => (
                  <li key={o.id}>
                    <Link href={`/outreach/${o.id}`} className="font-medium hover:underline hover:underline-offset-4">
                      {o.subject || OUTREACH_KIND_LABELS[o.kind as OutreachKind]}
                    </Link>
                    <span className="block text-muted-foreground">
                      {OUTREACH_STATUS_LABELS[o.status as OutreachStatus]}
                      {firstOf(o.contact)?.name && ` · ${firstOf(o.contact)?.name}`}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          )}

          <section aria-labelledby="about" className="space-y-3">
            <h2 id="about" className="text-lg">
              About
            </h2>
            <CompanyForm
              companyId={c.id}
              values={{
                website: c.website ?? "",
                industry: c.industry ?? "",
                employeeRange: c.employee_range ?? "",
                fundingStage: c.funding_stage ?? "",
                location: c.location ?? "",
                notes: c.notes ?? "",
              }}
            />
          </section>
        </aside>
      </PageBody>
    </>
  );
}

function DetailSkeleton() {
  return (
    <div className="space-y-4 px-5 py-10 lg:px-10" role="status" aria-label="Loading">
      <Skeleton className="h-3 w-24" />
      <Skeleton className="h-9 w-1/2" />
      <Skeleton className="mt-10 h-40 w-full max-w-3xl" />
    </div>
  );
}

export default function CompanyPage(props: PageProps<"/companies/[id]">) {
  return (
    <Suspense fallback={<DetailSkeleton />}>
      <Detail {...props} />
    </Suspense>
  );
}
