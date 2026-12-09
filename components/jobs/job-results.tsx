import Link from "next/link";
import { List, Plus, Table2 } from "lucide-react";
import { Pagination, PastLastPage, ResultSummary, SortSelect, ViewSwitch } from "@/components/list/list-controls";
import { EmptyState } from "@/components/page";
import { Button } from "@/components/ui/button";
import { requireOnboardedUser } from "@/lib/auth";
import { activeFilterCount, JOB_SORT_LABELS, JOB_SORTS, jobStateParams, parseJobListState, type JobFilters } from "@/lib/jobs/filters";
import { jobFilterOptions, listJobs } from "@/lib/jobs/queries";
import { JobFiltersForm } from "./job-filters";
import { JobList } from "./job-list";
import { JobTable } from "./job-table";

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
  const parsed = parseJobListState(await searchParams);
  const state = { ...parsed, filters: { ...parsed.filters, ...force } };
  const [{ jobs, page }, options] = await Promise.all([listJobs(supabase, user.id, state), jobFilterOptions(supabase, user.id)]);

  // URL params that reproduce this view, minus anything the page forces.
  const params = jobStateParams(state);
  for (const key of Object.keys(force ?? {})) delete params[key];
  const keep = { sort: params.sort, view: params.view, per: params.per };
  const filtered = activeFilterCount(state.filters, force) > 0;

  return (
    <div className="space-y-6">
      <JobFiltersForm filters={state.filters} action={basePath} hideStatus={Boolean(force?.status)} keep={keep} options={options} />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground tabular" role="status">
          <ResultSummary page={page} noun={["job", "jobs"]} />
        </p>
        <div className="flex flex-wrap items-center gap-3">
          <SortSelect action={basePath} params={params} value={state.sort} options={JOB_SORTS.map((s) => ({ value: s, label: JOB_SORT_LABELS[s] }))} />
          <ViewSwitch
            basePath={basePath}
            params={params}
            current={state.view}
            options={[
              { key: "list", value: undefined, label: "List", icon: <List className="size-3.5" /> },
              { key: "table", value: "table", label: "Table", icon: <Table2 className="size-3.5" /> },
            ]}
          />
        </div>
      </div>

      {jobs.length > 0 ? (
        <>
          {state.view === "table" ? (
            <JobTable jobs={jobs} sort={state.sort} basePath={basePath} params={params} />
          ) : (
            <JobList jobs={jobs} />
          )}
          <Pagination basePath={basePath} params={params} page={page} />
        </>
      ) : page.outOfRange ? (
        <PastLastPage basePath={basePath} params={params} page={page} />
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
