import Link from "next/link";
import { Columns3, Search, Table2 } from "lucide-react";
import { fieldClass, HiddenParams, Pagination, PastLastPage, ResultSummary, SortSelect, ViewSwitch } from "@/components/list/list-controls";
import { EmptyState } from "@/components/page";
import { Button } from "@/components/ui/button";
import { requireOnboardedUser } from "@/lib/auth";
import { listApplications, listStatuses } from "@/lib/applications/queries";
import {
  APPLICATION_SORT_LABELS,
  APPLICATION_SORTS,
  applicationStateParams,
  parseApplicationListState,
  type ApplicationStage,
} from "@/lib/applications/schema";
import { requestTime } from "@/lib/clock";
import { absoluteDate, formatDay } from "@/lib/format";
import { firstOf } from "@/lib/jobs/queries";
import { cn } from "@/lib/utils";
import { ApplicationBoard, type BoardCard } from "./application-board";
import { ApplicationTable } from "./application-table";

const STAGE_LABELS: Record<ApplicationStage, string> = { open: "In progress", closed: "Closed", all: "Everything" };

/** Session-dependent part of /applications. Render inside <Suspense>. */
export async function ApplicationResults({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { supabase, user, profile } = await requireOnboardedUser();
  const state = parseApplicationListState(await searchParams);
  const [{ applications, page }, statuses] = await Promise.all([listApplications(supabase, user.id, state), listStatuses(supabase, user.id)]);
  const basePath = "/applications";
  const params = applicationStateParams(state);
  const f = state.filters;
  const filtered = Boolean(f.q || f.status || f.stage || f.due);
  const tz = profile.timezone;
  const now = await requestTime();

  const columns = statuses.filter((s) => (f.stage === "open" ? !s.is_closed : f.stage === "closed" ? s.is_closed : true)).filter((s) => !f.status || s.id === f.status);
  const cards: BoardCard[] = applications.map((a) => {
    const job = firstOf(a.job);
    return {
      id: a.id,
      statusId: a.status_id,
      title: job?.title ?? "Untitled",
      company: job?.company_name ?? "",
      applied: formatDay(a.applied_at),
      nextInterview: absoluteDate(a.next_interview_at, tz),
      nextFollowUp: absoluteDate(a.next_follow_up_at, tz),
      followUpOverdue: Boolean(a.next_follow_up_at && Date.parse(a.next_follow_up_at) <= now),
    };
  });

  return (
    <div className="space-y-6">
      <form action={basePath} method="get" className="flex flex-wrap items-end gap-3" aria-label="Filter applications">
        <HiddenParams params={{ sort: params.sort, view: params.view, per: params.per }} omit={[]} />
        <label className="flex min-w-56 flex-1 flex-col gap-1 text-xs text-muted-foreground">
          Search
          <span className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
            <input name="q" aria-label="Search" type="search" defaultValue={f.q ?? ""} placeholder="Role or company" className={cn(fieldClass, "w-full pl-8")} />
          </span>
        </label>
        <label className="flex flex-col gap-1 text-xs text-muted-foreground">
          Stage
          {/* ux-lint-disable-next-line select-without-label */}
          <select name="stage" aria-label="Stage" defaultValue={f.stage ?? ""} className={fieldClass}>
            <option value="">Everything</option>
            <option value="open">{STAGE_LABELS.open}</option>
            <option value="closed">{STAGE_LABELS.closed}</option>
          </select>
        </label>
        <label className="flex flex-col gap-1 text-xs text-muted-foreground">
          Status
          {/* ux-lint-disable-next-line select-without-label */}
          <select name="status" aria-label="Status" defaultValue={f.status ?? ""} className={fieldClass}>
            <option value="">Any</option>
            {statuses.map((s) => (
              <option key={s.id} value={s.id}>
                {s.label}
              </option>
            ))}
          </select>
        </label>
        <label className="flex h-9 items-center gap-2 text-sm">
          <input type="checkbox" name="due" value="1" defaultChecked={Boolean(f.due)} className="size-4 accent-[var(--brand)]" />
          Follow-up due
        </label>
        <div className="flex gap-2">
          <Button type="submit" variant="secondary" className="h-9">
            Apply
          </Button>
          {filtered && (
            <Button variant="ghost" className="h-9" render={<Link href={basePath} />}>
              Clear
            </Button>
          )}
        </div>
      </form>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground tabular" role="status">
          <ResultSummary page={page} noun={["application", "applications"]} />
        </p>
        <div className="flex flex-wrap items-center gap-3">
          <SortSelect action={basePath} params={params} value={state.sort} options={APPLICATION_SORTS.map((s) => ({ value: s, label: APPLICATION_SORT_LABELS[s] }))} />
          <ViewSwitch
            basePath={basePath}
            params={params}
            current={state.view}
            options={[
              { key: "board", value: undefined, label: "Board", icon: <Columns3 className="size-3.5" /> },
              { key: "table", value: "table", label: "Table", icon: <Table2 className="size-3.5" /> },
            ]}
          />
        </div>
      </div>

      {applications.length > 0 ? (
        <>
          {state.view === "table" ? (
            <ApplicationTable applications={applications} statuses={statuses} sort={state.sort} basePath={basePath} params={params} timeZone={tz} now={now} />
          ) : (
            <ApplicationBoard cards={cards} columns={columns} statuses={statuses} />
          )}
          {state.view === "board" && page.pageCount > 1 && (
            <p className="text-xs text-muted-foreground">The board shows this page only. Columns fill in as you page through.</p>
          )}
          <Pagination basePath={basePath} params={params} page={page} />
        </>
      ) : page.outOfRange ? (
        <PastLastPage basePath={basePath} params={params} page={page} />
      ) : filtered ? (
        <EmptyState title="No applications match">Try another search or clear the filters.</EmptyState>
      ) : (
        <EmptyState title="No applications yet" action={<Button variant="outline" render={<Link href="/shortlisted" />}>Open your shortlist</Button>}>
          Applications are only created when you choose to: open a job and select “Create application”.
        </EmptyState>
      )}
    </div>
  );
}
