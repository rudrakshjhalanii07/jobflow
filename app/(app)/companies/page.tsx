import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { ListSkeleton } from "@/components/loading";
import { EmptyState, PageBody, PageHeader } from "@/components/page";
import { Input } from "@/components/ui/input";
import { requireOnboardedUser } from "@/lib/auth";
import { listCompanies } from "@/lib/companies/queries";
import { companyDirectory, hasActivity, parseCompanyListState, type CompanyCounts } from "@/lib/companies/schema";
import { cn } from "@/lib/utils";

export const metadata: Metadata = { title: "Companies" };

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

function countLine(c: CompanyCounts): string {
  return [
    c.applications > 0 && plural(c.applications, "application"),
    c.asAgency > 0 && `agency on ${plural(c.asAgency, "application")}`,
    c.contacts > 0 && plural(c.contacts, "contact"),
    c.outreach > 0 && plural(c.outreach, "message"),
  ]
    .filter(Boolean)
    .join(" · ");
}

async function Directory({ searchParams }: PageProps<"/companies">) {
  const state = parseCompanyListState(await searchParams);
  const { supabase, user } = await requireOnboardedUser();
  const all = await listCompanies(supabase, user.id);
  const rows = companyDirectory(all, state);
  const active = all.filter((c) => hasActivity(c.counts)).length;
  const tab = (show: "active" | "all", label: string, n: number) => (
    <Link
      href={show === "active" ? `/companies${state.q ? `?q=${encodeURIComponent(state.q)}` : ""}` : `/companies?show=all${state.q ? `&q=${encodeURIComponent(state.q)}` : ""}`}
      aria-current={state.show === show ? "page" : undefined}
      className={cn("rounded-md px-3 py-1.5 text-sm", state.show === show ? "bg-muted font-medium text-foreground" : "text-muted-foreground hover:text-foreground")}
    >
      {label} <span className="tabular text-muted-foreground">{n}</span>
    </Link>
  );

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <nav aria-label="Which companies" className="flex gap-1">
          {tab("active", "Yours", active)}
          {tab("all", "All", all.length)}
        </nav>
        <form role="search" className="w-full max-w-xs">
          {state.show === "all" && <input type="hidden" name="show" value="all" />}
          <Input name="q" defaultValue={state.q ?? ""} placeholder="Search by name" aria-label="Search companies" className="bg-card" />
        </form>
      </div>
      {rows.length === 0 ? (
        <EmptyState title={state.q ? "No company matches" : state.show === "active" ? "Nothing of yours yet" : "No companies yet"}>
          {state.show === "active" && !state.q ? (
            <>
              A company shows here once you apply there, save someone who works there or write to them.{" "}
              <Link href="/companies?show=all" className="underline underline-offset-4">
                See every company jobs came from
              </Link>
              .
            </>
          ) : (
            "Companies are recorded as jobs come in."
          )}
        </EmptyState>
      ) : (
        <ul className="divide-y divide-border border-y border-border">
          {rows.map((c) => (
            <li key={c.id}>
              <Link href={`/companies/${c.id}`} className="grid gap-1 py-3 hover:bg-muted/40 sm:grid-cols-[1fr_auto] sm:items-baseline sm:gap-6 sm:px-2">
                <span className="min-w-0">
                  <span className="block truncate font-medium">{c.name}</span>
                  {hasActivity(c.counts) && <span className="block truncate text-sm text-muted-foreground">{countLine(c.counts)}</span>}
                </span>
                <span className="text-sm text-muted-foreground tabular">
                  {c.counts.openJobs > 0 ? plural(c.counts.openJobs, "open job") : c.counts.jobs > 0 ? "No open jobs" : "No jobs"}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export default function CompaniesPage(props: PageProps<"/companies">) {
  return (
    <>
      <PageHeader
        title="Companies"
        description="Every company jobs came from. “Yours” are the ones you applied to, know someone at or wrote to. An agency is listed with the applications it handles, never as the employer."
      />
      <PageBody>
        <Suspense fallback={<ListSkeleton />}>
          <Directory {...props} />
        </Suspense>
      </PageBody>
    </>
  );
}
