import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { ArrowRight, Plus } from "lucide-react";
import { RelevanceMark } from "@/components/jobs/relevance";
import { EmptyState, PageBody, PageHeader, SectionTitle } from "@/components/page";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { requireOnboardedUser } from "@/lib/auth";
import { isConfigured } from "@/lib/eligibility/classify";
import { toEligibilityProfile } from "@/lib/eligibility/service";
import { relativeDate, workplaceUnlessInLocation } from "@/lib/format";
import { effectiveRelevance, getOverview } from "@/lib/jobs/queries";

export const metadata: Metadata = { title: "Overview" };

function Stat({ label, value, href, note }: { label: string; value: number; href?: string; note?: string }) {
  const body = (
    <>
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd className="mt-1 font-heading text-4xl tabular">{value.toLocaleString("en")}</dd>
      {note && <dd className="mt-1 text-xs text-muted-foreground">{note}</dd>}
    </>
  );
  return href ? (
    <Link href={href} className="block rounded-md py-1 transition-colors hover:text-brand-ink">
      {body}
    </Link>
  ) : (
    <div className="py-1">{body}</div>
  );
}

async function OverviewContent() {
  const { supabase, user, profile } = await requireOnboardedUser();
  const eligibilityConfigured = isConfigured(toEligibilityProfile(profile));
  const o = await getOverview(supabase, user.id, eligibilityConfigured);
  const firstName = profile.full_name?.split(" ")[0];

  return (
    <>
      <PageHeader
        eyebrow={new Date().toLocaleDateString("en", { weekday: "long", day: "numeric", month: "long", timeZone: profile.timezone ?? undefined })}
        title={firstName ? `Good to see you, ${firstName}` : "Overview"}
        description={
          o.total === 0
            ? "No jobs yet. Add one you found, and it will be sorted against your stack."
            : `${o.today} new today, ${o.week} this week.`
        }
        actions={
          <Button render={<Link href="/jobs/new" />}>
            <Plus /> Add a job
          </Button>
        }
      />
      <PageBody className="space-y-14">
        <dl className="grid grid-cols-2 gap-x-8 gap-y-8 border-b border-border pb-10 sm:grid-cols-3 lg:grid-cols-6">
          <Stat label="Jobs discovered" value={o.total} href="/jobs?show=all&status=all" />
          <Stat label="Highly relevant" value={o.highly} href="/jobs?relevance=highly_relevant" />
          <Stat label="Relevant" value={o.relevant} href="/jobs?relevance=relevant" />
          <Stat label="To review" value={o.review} href="/jobs?relevance=review" />
          <Stat label="Shortlisted" value={o.shortlisted} href="/shortlisted" />
          <Stat label="Applications" value={o.applications} href="/applications" note={`${o.openApplications} in progress`} />
        </dl>

        <section>
          <SectionTitle
            aside={
              o.recent.length > 0 && (
                <Link href="/jobs" className="inline-flex items-center gap-1 hover:text-foreground">
                  All matches <ArrowRight className="size-3.5" />
                </Link>
              )
            }
          >
            Latest matches
          </SectionTitle>
          {o.recent.length === 0 ? (
            <EmptyState
              title="Nothing collected yet"
              action={
                <Button variant="outline" render={<Link href="/jobs/new" />}>
                  Add your first job
                </Button>
              }
            >
              Paste a posting from LinkedIn or a careers page. Automatic collection from job boards arrives in milestone 3.
            </EmptyState>
          ) : (
            <ul className="divide-y divide-border border-y border-border">
              {o.recent.map((j) => (
                <li key={j.id}>
                  <Link href={`/jobs/${j.id}`} className="grid gap-1 py-4 hover:bg-muted/40 sm:grid-cols-[1fr_auto] sm:items-center sm:gap-6 sm:px-2">
                    <span className="min-w-0">
                      <span className="block truncate font-medium">{j.title}</span>
                      <span className="block truncate text-sm text-muted-foreground">
                        {[j.company_name, j.location, workplaceUnlessInLocation(j.workplace_type, j.location)].filter(Boolean).join(" · ")}
                      </span>
                    </span>
                    <span className="flex items-center gap-4 text-xs text-muted-foreground">
                      <RelevanceMark relevance={effectiveRelevance(j)} />
                      {relativeDate(j.created_at)}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="grid gap-10 md:grid-cols-2">
          <div>
            <SectionTitle>Follow-ups due</SectionTitle>
            <p className="text-sm text-muted-foreground">Reminders arrive with milestone 4. Nothing is tracked here yet.</p>
          </div>
          <div>
            <SectionTitle>Today</SectionTitle>
            <p className="text-sm text-muted-foreground">
              {o.today === 0 ? "No jobs added today." : `${o.today} job${o.today === 1 ? "" : "s"} added today.`}{" "}
              {o.review > 0 && (
                <Link href="/jobs?relevance=review" className="text-foreground underline underline-offset-4">
                  {o.review} waiting for review
                </Link>
              )}
            </p>
            {eligibilityConfigured ? (
              (o.notOpen > 0 || o.unclear > 0) && (
                <p className="mt-2 text-sm text-muted-foreground">
                  Relevant but hidden:{" "}
                  <Link href="/jobs?elig=not_eligible" className="text-foreground underline underline-offset-4">
                    {o.notOpen} not open to you
                  </Link>
                  ,{" "}
                  <Link href="/jobs?elig=unclear" className="text-foreground underline underline-offset-4">
                    {o.unclear} unclear
                  </Link>
                  .
                </p>
              )
            ) : (
              <p className="mt-2 text-sm text-muted-foreground">
                <Link href="/settings#eligibility" className="text-foreground underline underline-offset-4">
                  Say where you can work
                </Link>{" "}
                to hide jobs that aren&rsquo;t open to you.
              </p>
            )}
          </div>
        </section>
      </PageBody>
    </>
  );
}

function OverviewSkeleton() {
  return (
    <div className="space-y-10 px-5 py-12 lg:px-10" role="status" aria-label="Loading">
      <Skeleton className="h-9 w-80" />
      <div className="grid grid-cols-2 gap-8 sm:grid-cols-3 lg:grid-cols-6">
        {Array.from({ length: 6 }, (_, i) => (
          <Skeleton key={i} className="h-16" />
        ))}
      </div>
      <Skeleton className="h-48 w-full" />
    </div>
  );
}

export default function OverviewPage() {
  return (
    <Suspense fallback={<OverviewSkeleton />}>
      <OverviewContent />
    </Suspense>
  );
}
