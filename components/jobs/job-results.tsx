import Link from "next/link";
import { Plus } from "lucide-react";
import { EmptyState } from "@/components/page";
import { Button } from "@/components/ui/button";
import { requireOnboardedUser } from "@/lib/auth";
import { listJobs, parseJobFilters, type JobFilters } from "@/lib/jobs/queries";
import { JobFiltersForm } from "./job-filters";
import { JobList } from "./job-list";

/** Session-dependent part of a jobs page. Render inside <Suspense>. */
export async function JobResults({
  searchParams,
  basePath,
  force,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
  basePath: string;
  force?: Partial<JobFilters>;
}) {
  const { supabase, user } = await requireOnboardedUser();
  const filters = { ...parseJobFilters(await searchParams), ...force };
  const { jobs, count } = await listJobs(supabase, user.id, filters);
  const filtered = Object.entries(filters).some(([k, v]) => v && !(force && k in force));

  return (
    <div className="space-y-6">
      <JobFiltersForm filters={filters} action={basePath} hideStatus={Boolean(force?.status)} />
      <p className="text-sm text-muted-foreground tabular">
        {count === 0 ? "No jobs" : count === 1 ? "1 job" : `${count} jobs`}
        {count > jobs.length && `, showing the newest ${jobs.length}`}
      </p>
      {jobs.length > 0 ? (
        <JobList jobs={jobs} />
      ) : filtered ? (
        <EmptyState title="Nothing matches these filters">Try widening the search or clearing a filter.</EmptyState>
      ) : force?.status === "shortlisted" ? (
        <EmptyState title="No shortlisted jobs yet" action={<Button variant="outline" render={<Link href="/jobs" />}>Browse jobs</Button>}>
          Star a job in Discover to keep it here while you decide whether to apply.
        </EmptyState>
      ) : (
        <EmptyState
          title="No jobs yet"
          action={
            <Button render={<Link href="/jobs/new" />}>
              <Plus /> Add a job
            </Button>
          }
        >
          Paste a posting you found, or connect sources in milestone 3 to collect jobs automatically.
        </EmptyState>
      )}
    </div>
  );
}
