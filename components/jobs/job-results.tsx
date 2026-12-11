import Link from "next/link";
import { List, Plus, Table2 } from "lucide-react";
import { Pagination, PastLastPage, ResultSummary, SortSelect, ViewSwitch } from "@/components/list/list-controls";
import { EmptyState } from "@/components/page";
import { Button } from "@/components/ui/button";
import { requireOnboardedUser } from "@/lib/auth";
import { isConfigured } from "@/lib/eligibility/classify";
import { toEligibilityProfile } from "@/lib/eligibility/service";
import { activeFilterCount, JOB_SORT_LABELS, JOB_SORTS, jobStateParams, parseJobListState, type JobFilters } from "@/lib/jobs/filters";
import { jobFilterOptions, listJobs } from "@/lib/jobs/queries";
import { listHref } from "@/lib/list-params";
import { cn } from "@/lib/utils";
import { StartApplications } from "@/components/applications/start-application";
import { JobFiltersForm } from "./job-filters";
import { JobList } from "./job-list";
import { JobTable } from "./job-table";

type Params = Record<string, string | string[] | undefined>;

/** Discover's views: the default matches, the review queues, jobs abroad, everything. */
function DiscoverTabs({ basePath, params, filters }: { basePath: string; params: Params; filters: JobFilters }) {
  const keep = { q: params.q, sort: params.sort, view: params.view, per: params.per };
  const only = (k: "relevance" | "elig" | "route", v?: string) =>
    (["relevance", "elig", "route"] as const).every((key) => (key === k ? filters[key] === v : !filters[key]));
  const current =
    filters.show === "all"
      ? "all"
      : only("relevance", undefined)
        ? "matches"
        : only("relevance", "review")
          ? "review"
          : only("elig", "unclear")
            ? "unclear"
            : only("route", "abroad")
              ? "abroad"
              : null;
  const tabs = [
    { key: "matches", label: "Matches", href: listHref(basePath, keep) },
    { key: "review", label: "Review", href: listHref(basePath, keep, { relevance: "review" }) },
    { key: "unclear", label: "Location unclear", href: listHref(basePath, keep, { elig: "unclear" }) },
    { key: "abroad", label: "Abroad", href: listHref(basePath, keep, { route: "abroad" }) },
    { key: "all", label: "Everything", href: listHref(basePath, keep, { show: "all" }) },
  ];
  return (
    <nav aria-label="Discover views" className="flex gap-1 overflow-x-auto border-b border-border">
      {tabs.map((t) => (
        <Link
          key={t.key}
          href={t.href}
          aria-current={current === t.key ? "page" : undefined}
          className={cn(
            "-mb-px shrink-0 border-b-2 px-3 py-2 text-sm whitespace-nowrap",
            current === t.key ? "border-brand font-medium text-foreground" : "border-transparent text-muted-foreground hover:text-foreground",
          )}
        >
          {t.label}
        </Link>
      ))}
    </nav>
  );
}

/** Session-dependent part of a jobs page. Render inside <Suspense>. */
export async function JobResults({
  searchParams,
  basePath,
  force,
  discover,
  startable,
}: {
  searchParams: Promise<Params>;
  basePath: string;
  force?: Partial<JobFilters>;
  /** Discover's default view: relevant jobs open to you, plus your own submissions. */
  discover?: boolean;
  /** Offer "Start application" on jobs not yet in the pipeline (Shortlisted). */
  startable?: boolean;
}) {
  const { supabase, user, profile } = await requireOnboardedUser();
  const parsed = parseJobListState(await searchParams);
  const state = { ...parsed, filters: { ...parsed.filters, ...force } };
  const eligibilityConfigured = isConfigured(toEligibilityProfile(profile));
  const [{ jobs, page }, options] = await Promise.all([
    listJobs(supabase, user.id, state, { discover, eligibilityConfigured }),
    jobFilterOptions(supabase, user.id),
  ]);

  // URL params that reproduce this view, minus anything the page forces.
  const params = jobStateParams(state);
  for (const key of Object.keys(force ?? {})) delete params[key];
  const keep = { sort: params.sort, view: params.view, per: params.per, show: params.show };
  const filtered = activeFilterCount(state.filters, force) > 0;
  const notStarted = startable ? jobs.filter((j) => (Array.isArray(j.applications) ? j.applications.length === 0 : !j.applications)).map((j) => j.id) : [];

  return (
    <div className="space-y-6">
      {discover && <DiscoverTabs basePath={basePath} params={params} filters={state.filters} />}
      <JobFiltersForm
        filters={state.filters}
        action={basePath}
        hideStatus={Boolean(force?.status)}
        keep={keep}
        options={options}
        homeCountry={profile?.residence_country ?? null}
        defaults={discover && state.filters.show !== "all" ? { relevance: "Relevant (default)", elig: eligibilityConfigured ? "Open to you (default)" : "Any", route: eligibilityConfigured ? "Not abroad (default)" : "Any" } : undefined}
      />
      {discover && !eligibilityConfigured && (
        <p className="text-sm text-muted-foreground">
          Every location is shown until you{" "}
          <Link href="/settings#eligibility" className="text-foreground underline underline-offset-4">
            say where you can work
          </Link>
          .
        </p>
      )}

      {startable && notStarted.length > 1 && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-md bg-brand-wash px-4 py-3 text-sm text-brand-ink">
          <p>
            {notStarted.length} jobs on this page aren&rsquo;t in your pipeline yet. Starting one adds it to Interested; nothing is sent.
          </p>
          <StartApplications jobIds={notStarted} label={`Start all ${notStarted.length}`} />
        </div>
      )}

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
            <JobTable jobs={jobs} sort={state.sort} basePath={basePath} params={params} homeCountry={profile?.residence_country} />
          ) : (
            <JobList jobs={jobs} homeCountry={profile?.residence_country} startable={startable} />
          )}
          <Pagination basePath={basePath} params={params} page={page} />
        </>
      ) : page.outOfRange ? (
        <PastLastPage basePath={basePath} params={params} page={page} />
      ) : filtered ? (
        <EmptyState title="Nothing matches these filters">Try widening the search or clearing a filter.</EmptyState>
      ) : discover && state.filters.show !== "all" ? (
        <EmptyState
          title="No matches yet"
          action={
            <Button variant="outline" render={<Link href={listHref(basePath, { show: "all" })} />}>
              See everything
            </Button>
          }
        >
          Nothing relevant and open to you so far. Jobs you add yourself always appear here.
        </EmptyState>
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
