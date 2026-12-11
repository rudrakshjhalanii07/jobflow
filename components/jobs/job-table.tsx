import Link from "next/link";
import { ArrowDown } from "lucide-react";
import { ApplicationBadge } from "@/components/applications/application-badge";
import { ClosedMark } from "./closed-mark";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { TRIAGE_LABELS, isOneOf, TRIAGE_STATUSES } from "@/lib/domain";
import { employmentLabel, formatExperience, formatSalary, relativeDate, workplaceUnlessInLocation } from "@/lib/format";
import type { JobSort } from "@/lib/jobs/filters";
import { effectiveRelevance, firstOf, type JobListItem } from "@/lib/jobs/queries";
import { listHref } from "@/lib/list-params";
import { cn } from "@/lib/utils";
import { asEligibility, asRoute, EligibilityMark } from "./eligibility";
import { RelevanceMark } from "./relevance";
import { TechChip, chipsFor } from "./tech-chips";
import { TriageButtons } from "./triage-buttons";

type Params = Record<string, string | string[] | undefined>;

function SortHeader({
  label,
  sort,
  current,
  basePath,
  params,
  className,
}: {
  label: string;
  sort: JobSort;
  current: JobSort;
  basePath: string;
  params: Params;
  className?: string;
}) {
  const active = sort === current;
  return (
    <TableHead className={className} aria-sort={active ? (sort === "company" || sort === "title" ? "ascending" : "descending") : undefined}>
      <Link
        href={listHref(basePath, params, { sort: sort === "newest" ? undefined : sort })}
        className={cn("inline-flex items-center gap-1 hover:text-foreground", active && "text-foreground")}
      >
        {label}
        {active && <ArrowDown className={cn("size-3", (sort === "company" || sort === "title") && "rotate-180")} aria-hidden />}
      </Link>
    </TableHead>
  );
}

/** Dense view of the same page of jobs as the list; same filters, sort and paging. */
export function JobTable({
  jobs,
  sort,
  basePath,
  params,
  homeCountry,
}: {
  jobs: JobListItem[];
  sort: JobSort;
  basePath: string;
  params: Params;
  homeCountry?: string | null;
}) {
  const header = { current: sort, basePath, params };
  return (
    <Table className="min-w-[960px]">
      <TableHeader>
        <TableRow className="text-xs">
          <SortHeader label="Relevance" sort="relevance" {...header} className="w-36" />
          <SortHeader label="Role" sort="title" {...header} />
          <SortHeader label="Company" sort="company" {...header} />
          <TableHead>Location</TableHead>
          <TableHead>Type</TableHead>
          <TableHead>Experience</TableHead>
          <SortHeader label="Salary" sort="salary" {...header} />
          <TableHead>Stack</TableHead>
          <SortHeader label="Posted" sort="posted" {...header} />
          <TableHead className="text-right">Actions</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {jobs.map((job) => {
          const chips = chipsFor(firstOf(job.job_matches), job.job_technologies).slice(0, 3);
          const application = firstOf(job.applications);
          return (
            <TableRow key={job.id} className="align-top">
              <TableCell>
                <RelevanceMark relevance={effectiveRelevance(job)} overridden={Boolean(job.relevance_override)} />
              </TableCell>
              <TableCell className="max-w-64 whitespace-normal">
                <Link href={`/jobs/${job.id}`} className="font-medium hover:underline hover:underline-offset-4">
                  {job.title}
                </Link>
                <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                  {isOneOf(TRIAGE_STATUSES, job.triage_status) && job.triage_status !== "new" && <span>{TRIAGE_LABELS[job.triage_status]}</span>}
                  <ClosedMark closedAt={job.closed_at} />
                  <ApplicationBadge application={application} />
                </div>
              </TableCell>
              <TableCell className="max-w-48 whitespace-normal">{job.company_name}</TableCell>
              <TableCell className="max-w-44 whitespace-normal text-muted-foreground">
                {[job.location, workplaceUnlessInLocation(job.workplace_type, job.location)].filter(Boolean).join(" · ") || "—"}
                <EligibilityMark
                  className="mt-1 flex"
                  eligibility={asEligibility(job.effective_eligibility)}
                  overridden={Boolean(job.eligibility_override)}
                  route={asRoute(job.eligibility_route)}
                  homeCountry={homeCountry}
                  reason={firstOf(job.job_eligibility)?.reasons[0]}
                />
              </TableCell>
              <TableCell className="text-muted-foreground">{employmentLabel(job.employment_type) ?? "—"}</TableCell>
              <TableCell className="text-muted-foreground tabular">{formatExperience(job.experience_min, job.experience_max) ?? "—"}</TableCell>
              <TableCell className="tabular">{formatSalary(job) ?? <span className="text-muted-foreground">—</span>}</TableCell>
              <TableCell>
                <div className="flex max-w-56 flex-wrap gap-1">
                  {chips.map((c) => (
                    <TechChip key={c.slug} slug={c.slug} kind={c.kind} optional={c.optional} />
                  ))}
                </div>
              </TableCell>
              <TableCell className="text-muted-foreground">{relativeDate(job.published_at ?? job.created_at)}</TableCell>
              <TableCell>
                <div className="flex justify-end">
                  <TriageButtons jobId={job.id} status={job.triage_status} compact />
                </div>
              </TableCell>
            </TableRow>
          );
        })}
      </TableBody>
    </Table>
  );
}
