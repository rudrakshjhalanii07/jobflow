import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { ArrowLeft, ArrowUpRight } from "lucide-react";
import { AgencyReading, duplicateItems } from "@/components/applications/agency-reading";
import { ApplicationBadge } from "@/components/applications/application-badge";
import { DuplicateList } from "@/components/applications/duplicate-list";
import { CreateApplicationForm } from "@/components/applications/create-application-form";
import { ClosedMark } from "@/components/jobs/closed-mark";
import { asEligibility, asRoute, EligibilityMark } from "@/components/jobs/eligibility";
import { RelevanceMark } from "@/components/jobs/relevance";
import { TechChip, chipsFor, type ChipKind } from "@/components/jobs/tech-chips";
import { TriageButtons } from "@/components/jobs/triage-buttons";
import { PageBody } from "@/components/page";
import { Skeleton } from "@/components/ui/skeleton";
import { requireOnboardedUser } from "@/lib/auth";
import { ELIGIBILITY_LABELS, SOURCE_LABELS, TRIAGE_LABELS, isOneOf, JOB_SOURCES, TRIAGE_STATUSES } from "@/lib/domain";
import { duplicateReport, withApplications } from "@/lib/applications/duplicate-check";
import { listStatuses } from "@/lib/applications/queries";
import { absoluteDate, employmentLabel, formatDay, formatExperience, formatSalary, relativeDate, workplaceLabel } from "@/lib/format";
import { effectiveRelevance, firstOf, getJob } from "@/lib/jobs/queries";
import { postingEmails } from "@/lib/outreach/extract";
import { PostingEmails } from "@/components/contacts/posting-emails";
import { EligibilityOverride, JobNotes, RelevanceOverride } from "./job-controls";

export const metadata: Metadata = { title: "Job" };

const GROUPS: { kind: ChipKind; label: string }[] = [
  { kind: "core", label: "Core matches" },
  { kind: "secondary", label: "Secondary matches" },
  { kind: "learning", label: "Learning" },
  { kind: "excluded", label: "Excluded" },
  { kind: "missing", label: "Not in your stack" },
  { kind: "other", label: "Other" },
];

const SUBMITTED_VIA_TEXT: Record<string, string> = {
  app_form: "Added by you through the form.",
  ingest_webhook: "Arrived through the ingestion webhook.",
  collector: "Collected from a job board.",
};

const sourceLabel = (s: string) => (isOneOf(JOB_SOURCES, s) ? SOURCE_LABELS[s] : s);

async function JobDetail({ params, searchParams }: PageProps<"/jobs/[id]">) {
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  const { supabase, user, profile } = await requireOnboardedUser();
  const [job, statuses, report] = await Promise.all([getJob(supabase, user.id, id), listStatuses(supabase, user.id), duplicateReport(supabase, user.id, id)]);
  if (!job || !report) notFound();
  const duplicates = duplicateItems(report.duplicates, sourceLabel);
  const repeatApplications = duplicateItems(withApplications(report.duplicates), sourceLabel);
  const application = firstOf(job.applications);

  const match = Array.isArray(job.job_matches) ? job.job_matches[0] : job.job_matches;
  const eligibilityCheck = firstOf(job.job_eligibility);
  const chips = chipsFor(match, job.job_technologies);
  const company = Array.isArray(job.companies) ? job.companies[0] : job.companies;
  const link = job.apply_url ?? job.source_url;
  const emails = postingEmails(job.description);
  const savedContacts: Record<string, string> = {};
  if (emails.length) {
    const { data } = await supabase.from("contacts").select("id, email").eq("user_id", user.id).in("email", emails.map((e) => e.email));
    for (const c of data ?? []) if (c.email) savedContacts[c.email.toLowerCase()] = c.id;
  }
  const sources = [...new Set((job.job_sightings ?? []).map((s) => s.source))];
  const facts: [string, string | null][] = [
    ["Location", job.location],
    ["Workplace", workplaceLabel(job.workplace_type)],
    ["Employment", employmentLabel(job.employment_type)],
    ["Experience", formatExperience(job.experience_min, job.experience_max)],
    ["Salary", formatSalary(job)],
    ["Posted", absoluteDate(job.published_at)],
  ];
  const meta = job.source_metadata as { inferred?: string[]; link_check?: { verdict?: string; reason?: string; checked_at?: string } } | null;
  const inferred = meta?.inferred ?? [];
  const linkCheck = meta?.link_check;

  return (
    <>
      <header className="border-b border-border px-5 pt-8 pb-6 lg:px-10 lg:pt-10">
        <Link href="/jobs" className="mb-6 inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground">
          <ArrowLeft className="size-4" /> Discover
        </Link>
        {sp.application === "deleted" && (
          <p role="status" className="mb-5 rounded-md bg-muted px-3 py-2 text-sm">
            Application deleted. The job is still here.
          </p>
        )}
        {sp.added === "1" && (
          <p role="status" className="mb-5 rounded-md bg-brand-wash px-3 py-2 text-sm text-brand-ink">
            Saved and matched against your stack.
          </p>
        )}
        {job.closed_at && (
          <p role="status" className="mb-5 rounded-md bg-muted px-3 py-2 text-sm">
            {linkCheck?.verdict === "closed" && linkCheck.reason
              ? `Closed on ${formatDay(job.closed_at)}: ${linkCheck.reason} The role is probably filled.`
              : `This posting has been gone from its board since ${formatDay(job.closed_at)}, so the role is probably filled.`}{" "}
            If it comes back, JobFlow reopens it.
          </p>
        )}
        {!job.closed_at && linkCheck?.verdict === "link_broken" && (
          <p role="status" className="mb-5 rounded-md bg-muted px-3 py-2 text-sm">
            Apply link checked {formatDay(linkCheck.checked_at)}: {linkCheck.reason} The role may still be open; look for it on the
            company&rsquo;s site.
          </p>
        )}
        <div className="flex flex-col gap-5 lg:flex-row lg:items-end lg:justify-between">
          <div className="min-w-0 space-y-2">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
              <RelevanceMark relevance={effectiveRelevance(job)} overridden={Boolean(job.relevance_override)} />
              <EligibilityMark
                eligibility={asEligibility(job.effective_eligibility)}
                overridden={Boolean(job.eligibility_override)}
                route={asRoute(job.eligibility_route)}
                homeCountry={profile?.residence_country}
              />
              <ClosedMark closedAt={job.closed_at} />
            </div>
            <h1 className="text-3xl leading-tight sm:text-4xl">{job.title}</h1>
            <p className="text-base">
              <span className="font-medium">{job.company_name}</span>
              {job.location && <span className="text-muted-foreground"> · {job.location}</span>}
            </p>
          </div>
          <div className="flex flex-wrap items-end gap-3">
            <TriageButtons jobId={job.id} status={job.triage_status} />
            {link && (
              <a
                href={link}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex h-7 items-center gap-1 rounded-md bg-primary px-2.5 text-[0.8rem] font-medium text-primary-foreground hover:bg-primary/85"
              >
                Open posting <ArrowUpRight className="size-3.5" />
              </a>
            )}
          </div>
        </div>
      </header>

      <PageBody className="grid gap-12 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="min-w-0 space-y-10">
          <section aria-labelledby="stack" className="space-y-4">
            <h2 id="stack" className="text-xl">
              Stack match
            </h2>
            {match?.reasons?.length ? (
              <ul className="space-y-1 text-sm text-muted-foreground">
                {match.reasons.map((r: string) => (
                  <li key={r}>{r}</li>
                ))}
              </ul>
            ) : null}
            {chips.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                No technologies found in this posting{job.description ? "" : " (it has no description yet)"}.
              </p>
            ) : (
              <dl className="space-y-3">
                {GROUPS.map(({ kind, label }) => {
                  const list = chips.filter((c) => c.kind === kind);
                  if (!list.length) return null;
                  return (
                    <div key={kind} className="grid gap-2 sm:grid-cols-[10rem_1fr]">
                      <dt className="pt-0.5 text-sm text-muted-foreground">{label}</dt>
                      <dd className="flex flex-wrap gap-1.5">
                        {list.map((c) => (
                          <TechChip key={c.slug} slug={c.slug} kind={c.kind} optional={c.optional} />
                        ))}
                      </dd>
                    </div>
                  );
                })}
              </dl>
            )}
          </section>

          <section aria-labelledby="eligibility" className="space-y-3">
            <h2 id="eligibility" className="text-xl">
              Can you take it?
            </h2>
            {eligibilityCheck ? (
              <>
                <ul className="space-y-1 text-sm text-muted-foreground">
                  {eligibilityCheck.reasons.map((r: string) => (
                    <li key={r}>{r}</li>
                  ))}
                </ul>
                {job.eligibility_override && (
                  <p className="text-sm text-muted-foreground">You set this job to &ldquo;{ELIGIBILITY_LABELS[asEligibility(job.eligibility_override) ?? "unclear"]}&rdquo;; the automatic check above is kept for reference.</p>
                )}
              </>
            ) : (
              <p className="text-sm text-muted-foreground">
                Not checked yet.{" "}
                <Link href="/settings#eligibility" className="text-foreground underline underline-offset-4">
                  Say where you can work
                </Link>{" "}
                and every job is checked against it.
              </p>
            )}
            {job.submitted_via === "app_form" && (
              <p className="text-sm text-muted-foreground">You added this job yourself, so Discover always shows it.</p>
            )}
          </section>

          <section aria-labelledby="hiring" className="space-y-3">
            <h2 id="hiring" className="text-xl">
              Who&rsquo;s hiring
            </h2>
            <AgencyReading signal={report.agency} postingCompany={job.company_name} />
          </section>

          {emails.length > 0 && (
            <section aria-labelledby="posting-emails" className="space-y-3">
              <h2 id="posting-emails" className="text-xl">
                Addresses in the posting
              </h2>
              <PostingEmails jobId={job.id} emails={emails} saved={savedContacts} />
            </section>
          )}

          {duplicates.length > 0 && (
            <section aria-labelledby="duplicates" className="space-y-3">
              <h2 id="duplicates" className="text-xl">
                Possible duplicates
              </h2>
              <p className="text-sm text-muted-foreground">
                These may be the same opening, found elsewhere or posted by someone else. They stay separate jobs, each with its own source; nothing is merged.
              </p>
              <DuplicateList items={duplicates} />
            </section>
          )}

          <section aria-labelledby="description" className="space-y-4">
            <h2 id="description" className="text-xl">
              Description
            </h2>
            {job.description ? (
              <div className="max-w-[70ch] text-[0.95rem] leading-relaxed whitespace-pre-wrap">{job.description}</div>
            ) : (
              <p className="text-sm text-muted-foreground">
                No description was captured for this job.{link && " Open the posting to read it."}
              </p>
            )}
          </section>
        </div>

        <aside className="space-y-8 text-sm">
          <section className="space-y-3">
            <h2 className="text-lg">Details</h2>
            <dl className="divide-y divide-border border-y border-border">
              {facts.map(([k, val]) => (
                <div key={k} className="flex justify-between gap-4 py-2">
                  <dt className="text-muted-foreground">{k}</dt>
                  <dd className="text-right">{val ?? <span className="text-muted-foreground">—</span>}</dd>
                </div>
              ))}
            </dl>
            {inferred.length > 0 && (
              <p className="text-xs text-muted-foreground">Some details were read from the description: check them against the posting.</p>
            )}
          </section>

          <section className="space-y-3" aria-labelledby="application">
            <h2 id="application" className="text-lg">
              Application
            </h2>
            {application ? (
              <div className="space-y-2">
                <ApplicationBadge application={application} />
                <p className="text-muted-foreground">
                  Created {relativeDate(application.created_at)}
                  {application.applied_at && `, applied ${formatDay(application.applied_at)}`}.
                </p>
                <Link href={`/applications/${application.id}`} className="underline underline-offset-4">
                  Open application
                </Link>
              </div>
            ) : (
              <CreateApplicationForm jobId={job.id} statuses={statuses} duplicates={repeatApplications} />
            )}
          </section>

          <section className="space-y-3">
            <h2 className="text-lg">Relevance</h2>
            <RelevanceOverride jobId={job.id} override={job.relevance_override} />
          </section>

          <section className="space-y-3">
            <h2 className="text-lg">Eligibility</h2>
            <EligibilityOverride jobId={job.id} override={job.eligibility_override} />
          </section>

          <section className="space-y-3">
            <h2 className="text-lg">Notes</h2>
            <JobNotes jobId={job.id} notes={job.notes} />
          </section>

          {company && (
            <section className="space-y-2">
              <h2 className="text-lg">Company</h2>
              <p className="font-medium">{company.name}</p>
              {company.website && (
                <a href={company.website} target="_blank" rel="noopener noreferrer" className="text-muted-foreground underline underline-offset-4">
                  {company.website.replace(/^https?:\/\//, "")}
                </a>
              )}
              {[company.industry, company.employee_range, company.funding_stage].filter(Boolean).length > 0 && (
                <p className="text-muted-foreground">
                  {[company.industry, company.employee_range, company.funding_stage].filter(Boolean).join(" · ")}
                </p>
              )}
            </section>
          )}

          <section className="space-y-2 text-muted-foreground">
            <h2 className="text-lg text-foreground">Source</h2>
            <p>
              Found via {sources.length ? sources.map(sourceLabel).join(", ") : sourceLabel(job.source)}.
            </p>
            <p>{SUBMITTED_VIA_TEXT[job.submitted_via ?? ""] ?? "Added before JobFlow recorded how jobs arrive."}</p>
            <p>
              First seen {relativeDate(job.first_seen_at)}, last seen {relativeDate(job.last_seen_at)}.
            </p>
            <p>Status: {isOneOf(TRIAGE_STATUSES, job.triage_status) ? TRIAGE_LABELS[job.triage_status] : job.triage_status}</p>
            <p>Updated {absoluteDate(job.updated_at)}</p>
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
      <Skeleton className="h-9 w-2/3" />
      <Skeleton className="h-4 w-1/3" />
      <Skeleton className="mt-10 h-40 w-full max-w-3xl" />
    </div>
  );
}

export default function JobPage(props: PageProps<"/jobs/[id]">) {
  return (
    <Suspense fallback={<DetailSkeleton />}>
      <JobDetail {...props} />
    </Suspense>
  );
}
