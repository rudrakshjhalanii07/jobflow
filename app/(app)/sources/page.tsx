import type { Metadata } from "next";
import { Suspense } from "react";
import { EmptyState, PageBody, PageHeader } from "@/components/page";
import { SourceActions } from "@/components/sources/source-actions";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { requireOnboardedUser } from "@/lib/auth";
import { boardUrl, parseBoardKey } from "@/lib/discovery/ats";
import { Check, X } from "lucide-react";
import { relativeDate } from "@/lib/format";

export const metadata: Metadata = { title: "Sources" };

const GROUPS = [
  ["review", "Needs your review", "Boards JobFlow found with a relevant job open to you, but it could confirm the company only one way. Approve to collect them, or reject them: a rejected board comes back only if something material changes."],
  ["active", "Collected", "Checked automatically: every two hours while they have a relevant job open to you, daily otherwise."],
  ["dormant", "Dormant", "Verified boards with nothing relevant and open to you right now. Re-checked monthly."],
  ["paused", "Paused", "Stopped by you."],
  ["rejected", "Rejected", "Suggested again only with new evidence that it's the company's board, or a relevant role in a different place than the ones you rejected. It comes back here for review, never straight to collecting."],
] as const;

type Example = { title: string; location: string | null; relevance: string; eligibility: string | null; url: string | null };
type Via = { method?: string; url?: string | null; lead_evidence?: string; signals?: { ownership: string | null; name: string | null }; reasons?: string[]; examples?: Example[]; resurfaced?: { reason?: string; at?: string } };
type Stats = { postings?: number; relevant_and_open?: number };

const METHOD: Record<string, string> = {
  hn_post: "Linked in the company's HN hiring post",
  careers_page: "Found on the company's careers page",
  slug_guess: "Found by trying the company's name on the ATS",
  built_in: "Built in",
};

async function SourcesContent() {
  const { supabase, user } = await requireOnboardedUser();
  const [{ data: sources, error }, { data: leads }] = await Promise.all([
    supabase
      .from("source_configs")
      .select("id, name, source_type, status, board_key, confidence, discovered_via, stats, last_run_at, last_status, verified_at, next_run_at")
      .eq("user_id", user.id)
      .order("name"),
    supabase.from("company_leads").select("status").eq("user_id", user.id),
  ]);
  if (error) throw new Error(error.message);

  const leadCounts = (leads ?? []).reduce<Record<string, number>>((m, l) => ((m[l.status] = (m[l.status] ?? 0) + 1), m), {});
  const total = leads?.length ?? 0;

  if (!sources?.length) {
    return (
      <EmptyState title="No sources yet">
        Discovery runs every day: it reads Hacker News hiring posts, finds each company&rsquo;s job board and adds the ones with jobs for you.
      </EmptyState>
    );
  }

  return (
    <div className="space-y-12">
      <p className="text-sm text-muted-foreground">
        {total} companies found so far: {leadCounts.resolved ?? 0} with a job board, {leadCounts.no_board ?? 0} without a supported one
        {leadCounts.new ? `, ${leadCounts.new} still to check` : ""}
        {leadCounts.failed ? `, ${leadCounts.failed} to retry` : ""}.
      </p>
      {GROUPS.map(([status, title, blurb]) => {
        const rows = sources.filter((s) => s.status === status);
        if (rows.length === 0) return null;
        return (
          <section key={status} className="space-y-3">
            <div>
              <h2 className="text-xl">
                {title} <span className="text-muted-foreground">({rows.length})</span>
              </h2>
              <p className="max-w-2xl text-sm text-muted-foreground">{blurb}</p>
            </div>
            <ul className="divide-y divide-border rounded-lg border border-border">
              {rows.map((s) => {
                const via = (s.discovered_via ?? {}) as Via;
                const stats = (s.stats ?? {}) as Stats;
                const ref = s.board_key ? parseBoardKey(s.board_key) : null;
                return (
                  <li key={s.id} className="flex flex-col gap-3 p-4 sm:flex-row sm:items-start sm:justify-between">
                    <div className="min-w-0 space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-medium">{s.name}</span>
                        {ref && (
                          <a href={boardUrl(ref)} target="_blank" rel="noreferrer" className="text-sm text-muted-foreground underline-offset-4 hover:underline">
                            {s.board_key}
                          </a>
                        )}
                        {s.confidence && <Badge variant="outline">{s.confidence} confidence</Badge>}
                      </div>
                      <p className="text-sm text-muted-foreground">
                        {stats.postings !== undefined && `${stats.postings} postings, ${stats.relevant_and_open ?? 0} relevant and open to you. `}
                        {via.method && METHOD[via.method] ? `${METHOD[via.method]}. ` : ""}
                        {s.last_run_at ? `Last collected ${relativeDate(s.last_run_at)}${s.last_status && s.last_status !== "success" ? ` (${s.last_status})` : ""}.` : s.verified_at ? `Checked ${relativeDate(s.verified_at)}.` : ""}
                      </p>
                      {status === "review" && via.resurfaced?.reason && (
                        <p className="text-sm">
                          <span className="font-medium">You rejected this board earlier.</span> Back for review: {via.resurfaced.reason}.
                        </p>
                      )}
                      {status === "review" && (
                        <ul className="space-y-0.5 text-sm">
                          {via.signals?.ownership && <li className="flex gap-1.5"><Check className="mt-0.5 size-4 shrink-0" aria-label="Confirmed" />{via.signals.ownership}</li>}
                          {via.signals?.name && <li className="flex gap-1.5"><Check className="mt-0.5 size-4 shrink-0" aria-label="Confirmed" />{via.signals.name}</li>}
                          {(via.reasons ?? []).filter((r) => r.startsWith("Not") || r.startsWith("Board name does not")).map((r) => (
                            <li key={r} className="flex gap-1.5 text-muted-foreground"><X className="mt-0.5 size-4 shrink-0" aria-label="Missing" />{r}</li>
                          ))}
                        </ul>
                      )}
                      {(status === "review" || status === "active") && (via.examples ?? []).length > 0 && (
                        <ul className="space-y-0.5 text-sm">
                          {(via.examples ?? []).slice(0, 3).map((e) => (
                            <li key={`${e.title}-${e.url}`}>
                              {e.url ? (
                                <a href={e.url} target="_blank" rel="noreferrer" className="underline-offset-4 hover:underline">
                                  {e.title}
                                </a>
                              ) : (
                                e.title
                              )}
                              {e.location && <span className="text-muted-foreground"> · {e.location}</span>}
                            </li>
                          ))}
                        </ul>
                      )}
                      {via.lead_evidence && (
                        <a href={via.lead_evidence} target="_blank" rel="noreferrer" className="text-xs text-muted-foreground underline-offset-4 hover:underline">
                          Where it was found
                        </a>
                      )}
                    </div>
                    <SourceActions id={s.id} status={s.status} />
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}
    </div>
  );
}

export default function SourcesPage() {
  return (
    <>
      <PageHeader
        title="Sources"
        description="Where JobFlow looks for jobs. It finds these itself, from Hacker News hiring posts and the companies' own careers pages; you only review the uncertain ones."
      />
      <PageBody>
        <Suspense fallback={<Skeleton className="h-64 w-full" />}>
          <SourcesContent />
        </Suspense>
      </PageBody>
    </>
  );
}
