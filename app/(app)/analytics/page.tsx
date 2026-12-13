import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { ListSkeleton } from "@/components/loading";
import { EmptyState, PageBody, PageHeader, SectionTitle } from "@/components/page";
import { requireOnboardedUser } from "@/lib/auth";
import { requestTime } from "@/lib/clock";
import { applicationPaths, breakdown, funnel, median, rate, weekly, type BreakdownRow } from "@/lib/analytics/compute";
import { APPLICATION_CHANNEL_LABELS, APPLICATION_CHANNELS } from "@/lib/applications/schema";
import { isOneOf, JOB_SOURCES, SOURCE_LABELS } from "@/lib/domain";
import { analyticsInputs } from "@/lib/interviews/queries";

export const metadata: Metadata = { title: "Analytics" };

const sourceLabel = (s: string) => (isOneOf(JOB_SOURCES, s) ? SOURCE_LABELS[s] : s === "unknown" ? "Unknown" : s);
const channelLabel = (c: string) => (isOneOf(APPLICATION_CHANNELS, c) ? APPLICATION_CHANNEL_LABELS[c] : "Not recorded");
const weekLabel = (day: string) => new Date(`${day}T00:00:00Z`).toLocaleDateString("en", { day: "numeric", month: "short", timeZone: "UTC" });

function Figure({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div>
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd className="mt-1 font-heading text-4xl tabular">{value}</dd>
      {note && <dd className="mt-1 text-xs text-muted-foreground">{note}</dd>}
    </div>
  );
}

function BreakdownTable({ rows, label, caption }: { rows: BreakdownRow[]; label: (k: string) => string; caption: string }) {
  return (
    <table className="w-full border-collapse text-sm">
      <caption className="sr-only">{caption}</caption>
      <thead>
        <tr className="border-b border-border text-left text-xs text-muted-foreground">
          <th scope="col" className="py-2 pr-4 font-normal">{caption}</th>
          <th scope="col" className="py-2 pr-4 text-right font-normal">Applied</th>
          <th scope="col" className="py-2 pr-4 text-right font-normal">Heard back</th>
          <th scope="col" className="py-2 pr-4 text-right font-normal">Interview</th>
          <th scope="col" className="py-2 text-right font-normal">Offer</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.key} className="border-b border-border">
            <th scope="row" className="py-2 pr-4 text-left font-normal">{label(r.key)}</th>
            <td className="py-2 pr-4 text-right tabular">{r.applied}</td>
            <td className="py-2 pr-4 text-right tabular">
              {r.responded} <span className="text-muted-foreground">({rate(r.responded, r.applied)})</span>
            </td>
            <td className="py-2 pr-4 text-right tabular">
              {r.interviews} <span className="text-muted-foreground">({rate(r.interviews, r.applied)})</span>
            </td>
            <td className="py-2 text-right tabular">{r.offers}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

async function Analytics() {
  const { supabase, user } = await requireOnboardedUser();
  const now = new Date(await requestTime());
  const input = await analyticsInputs(supabase, user.id);
  const paths = applicationPaths(input.apps, input.transitions, input.statuses);
  const applied = paths.filter((p) => p.applied);

  if (paths.length === 0) {
    return (
      <EmptyState title="No applications yet">
        Analytics is built from your own applications and their status history. Start one from a shortlisted job, and the numbers appear here as it moves along.
      </EmptyState>
    );
  }

  const stages = funnel(paths);
  const weeks = weekly(paths, now);
  const peak = Math.max(1, ...weeks.map((w) => w.count));
  const days = median(applied.map((p) => p.daysToResponse).filter((d): d is number => d !== null));
  const waiting = applied.filter((p) => !p.responded && !p.closed).length;
  const bySource = breakdown(paths, (p) => p.source ?? "unknown");
  const byChannel = breakdown(paths, (p) => p.channel ?? "none");
  const agencyVsDirect = breakdown(paths, (p) => (p.agency ? "Through an agency" : "Without an agency"));
  const openOffers = input.offers.filter((o) => o.status === "pending" || o.status === "negotiating").length;
  const statusCounts = input.statuses
    .map((s) => ({ ...s, n: input.apps.filter((a) => a.status_id === s.id).length }))
    .filter((s) => s.n > 0)
    .sort((a, b) => a.position - b.position);

  return (
    <div className="space-y-14">
      <dl className="grid grid-cols-2 gap-8 border-b border-border pb-10 sm:grid-cols-4">
        <Figure label="Applications sent" value={String(applied.length)} note={`${paths.length - applied.length} not sent yet`} />
        <Figure label="Heard back" value={rate(stages[1].count, applied.length)} note={`${stages[1].count} of ${applied.length}; rejections count`} />
        <Figure label="Reached interview" value={rate(stages[2].count, applied.length)} note={`${stages[2].count} of ${applied.length}`} />
        <Figure label="Days to an answer" value={days === null ? "–" : String(Math.round(days))} note={days === null ? "No answers yet" : `median; ${waiting} still waiting`} />
      </dl>

      <section aria-labelledby="weekly">
        <SectionTitle aside="by the date you applied">
          <span id="weekly">Applications per week</span>
        </SectionTitle>
        <figure>
          <div className="flex h-40 items-end gap-1.5 border-b border-border" role="img" aria-label={`Applications per week for the last 12 weeks: ${weeks.map((w) => `${weekLabel(w.week)} ${w.count}`).join(", ")}`}>
            {weeks.map((w) => (
              <div key={w.week} className="group relative flex h-full flex-1 items-end" title={`Week of ${weekLabel(w.week)}: ${w.count}`}>
                <div className="w-full rounded-t-[4px] bg-brand transition-opacity group-hover:opacity-80" style={{ height: `${(w.count / peak) * 100}%`, minHeight: w.count ? 2 : 0 }} />
                {w.count > 0 && <span className="absolute -top-5 left-1/2 -translate-x-1/2 text-xs text-muted-foreground tabular">{w.count}</span>}
              </div>
            ))}
          </div>
          <div className="mt-1 flex gap-1.5 text-[11px] text-muted-foreground" aria-hidden>
            {weeks.map((w, i) => (
              <span key={w.week} className="flex-1 text-center">
                {i % 2 === 0 || i === weeks.length - 1 ? weekLabel(w.week) : ""}
              </span>
            ))}
          </div>
        </figure>
      </section>

      <section aria-labelledby="funnel">
        <SectionTitle aside="of the applications you sent">
          <span id="funnel">How far they got</span>
        </SectionTitle>
        <ul className="space-y-3">
          {stages.map((s) => (
            <li key={s.stage} className="grid grid-cols-[7rem_1fr_6rem] items-center gap-3 text-sm" title={`${s.label}: ${s.count}`}>
              <span>{s.label}</span>
              <span className="h-3 rounded-r-[4px] bg-muted">
                <span className="block h-full rounded-r-[4px] bg-brand" style={{ width: `${(s.ofApplied ?? 0) * 100}%`, minWidth: s.count ? 2 : 0 }} />
              </span>
              <span className="text-right tabular">
                {s.count} <span className="text-muted-foreground">{s.ofApplied === null ? "" : `(${Math.round(s.ofApplied * 100)}%)`}</span>
              </span>
            </li>
          ))}
        </ul>
        <p className="mt-3 text-xs text-muted-foreground">
          From each application&rsquo;s status history. A later stage counts the earlier ones: an offer you got without recording the interview still counts as an
          interview.
          {openOffers > 0 && (
            <>
              {" "}
              <Link href="/offers" className="underline underline-offset-4">
                {openOffers} open offer{openOffers === 1 ? "" : "s"}
              </Link>
              .
            </>
          )}
        </p>
      </section>

      {applied.length > 0 && (
        <section className="grid gap-12 lg:grid-cols-2">
          <div>
            <SectionTitle>Where the job came from</SectionTitle>
            <BreakdownTable rows={bySource} label={sourceLabel} caption="Source" />
          </div>
          <div className="space-y-10">
            <div>
              <SectionTitle>How you applied</SectionTitle>
              <BreakdownTable rows={byChannel} label={channelLabel} caption="Channel" />
            </div>
            <div>
              <SectionTitle>Agencies</SectionTitle>
              <BreakdownTable rows={agencyVsDirect} label={(k) => k} caption="Recruiter" />
            </div>
          </div>
        </section>
      )}

      <section aria-labelledby="now">
        <SectionTitle>
          <span id="now">Where everything is now</span>
        </SectionTitle>
        <ul className="divide-y divide-border border-y border-border text-sm">
          {statusCounts.map((s) => (
            <li key={s.id} className="flex justify-between py-2">
              <Link href={`/applications?status=${s.id}&view=table`} className="hover:underline hover:underline-offset-4">
                {s.label}
              </Link>
              <span className="tabular">{s.n}</span>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}

export default function AnalyticsPage() {
  return (
    <>
      <PageHeader title="Analytics" description="How your applications are going, counted from your own records. Small numbers swing a lot: read rates with their counts." />
      <PageBody>
        <Suspense fallback={<ListSkeleton />}>
          <Analytics />
        </Suspense>
      </PageBody>
    </>
  );
}
