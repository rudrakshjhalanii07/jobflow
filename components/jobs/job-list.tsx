import Link from "next/link";
import { ArrowUpRight } from "lucide-react";
import { SOURCE_LABELS, isOneOf, JOB_SOURCES } from "@/lib/domain";
import { ApplicationBadge } from "@/components/applications/application-badge";
import { StartApplications } from "@/components/applications/start-application";
import { effectiveRelevance, firstOf, type JobListItem } from "@/lib/jobs/queries";
import { employmentLabel, formatExperience, formatSalary, relativeDate, workplaceUnlessInLocation } from "@/lib/format";
import { ClosedMark } from "./closed-mark";
import { asEligibility, asRoute, EligibilityMark } from "./eligibility";
import { RelevanceMark } from "./relevance";
import { TechChip, chipsFor } from "./tech-chips";
import { TriageButtons } from "./triage-buttons";

export function JobList({ jobs, homeCountry, startable = false }: { jobs: JobListItem[]; homeCountry?: string | null; startable?: boolean }) {
  return (
    <ul className="divide-y divide-border border-y border-border">
      {jobs.map((job) => {
        const match = firstOf(job.job_matches);
        const chips = chipsFor(match, job.job_technologies);
        const shown = chips.slice(0, 7);
        const facts = [
          job.location,
          workplaceUnlessInLocation(job.workplace_type, job.location),
          employmentLabel(job.employment_type),
          formatExperience(job.experience_min, job.experience_max),
          formatSalary(job),
        ].filter(Boolean);
        const posted = relativeDate(job.published_at ?? job.created_at);
        const link = job.apply_url ?? job.source_url;

        return (
          <li key={job.id} className="group grid gap-3 py-5 sm:grid-cols-[1fr_auto] sm:gap-6">
            <div className="min-w-0 space-y-2">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <RelevanceMark relevance={effectiveRelevance(job)} overridden={Boolean(job.relevance_override)} />
                <EligibilityMark
                  eligibility={asEligibility(job.effective_eligibility)}
                  overridden={Boolean(job.eligibility_override)}
                  route={asRoute(job.eligibility_route)}
                  homeCountry={homeCountry}
                  reason={firstOf(job.job_eligibility)?.reasons[0]}
                />
                <ClosedMark closedAt={job.closed_at} />
                <ApplicationBadge application={firstOf(job.applications)} />
                <span className="text-xs text-muted-foreground">
                  {isOneOf(JOB_SOURCES, job.source) ? SOURCE_LABELS[job.source] : job.source}
                  {posted && ` · ${job.published_at ? "posted" : "added"} ${posted}`}
                </span>
              </div>
              <div>
                <Link href={`/jobs/${job.id}`} className="font-heading text-lg leading-snug hover:underline hover:underline-offset-4">
                  {job.title}
                </Link>
                <p className="text-sm">
                  <span className="font-medium">{job.company_name}</span>
                  {facts.length > 0 && <span className="text-muted-foreground"> · {facts.join(" · ")}</span>}
                </p>
              </div>
              {shown.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {shown.map((c) => (
                    <TechChip key={c.slug} slug={c.slug} kind={c.kind} optional={c.optional} />
                  ))}
                  {chips.length > shown.length && (
                    <span className="self-center text-xs text-muted-foreground">+{chips.length - shown.length} more</span>
                  )}
                </div>
              )}
            </div>
            <div className="flex items-start gap-1 sm:flex-col sm:items-end">
              <TriageButtons jobId={job.id} status={job.triage_status} compact />
              {startable && !firstOf(job.applications) && <StartApplications jobIds={[job.id]} />}
              {link && (
                <a
                  href={link}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex h-7 items-center gap-1 rounded-md px-2 text-xs text-muted-foreground hover:bg-muted hover:text-foreground"
                >
                  Original posting <ArrowUpRight className="size-3.5" />
                </a>
              )}
            </div>
          </li>
        );
      })}
    </ul>
  );
}
