import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { ListSkeleton } from "@/components/loading";
import { EmptyState, PageBody, PageHeader } from "@/components/page";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { requireOnboardedUser } from "@/lib/auth";
import { requestTime } from "@/lib/clock";
import { todayAsDay } from "@/lib/applications/schema";
import { EMPLOYMENT_LABELS, isOneOf, EMPLOYMENT_TYPES, WORKPLACE_LABELS, WORKPLACE_TYPES } from "@/lib/domain";
import { formatDay } from "@/lib/format";
import { listOffers } from "@/lib/interviews/queries";
import { convert, daysUntil, formatMoney, homeCurrency, HOURS_PER_YEAR, OFFER_STATUS_LABELS, offerTotals, parseRates, type OfferStatus } from "@/lib/interviews/schema";
import { firstOf } from "@/lib/jobs/queries";
import { cn } from "@/lib/utils";

export const metadata: Metadata = { title: "Offers" };

async function Comparison({ searchParams }: PageProps<"/offers">) {
  const sp = await searchParams;
  const { supabase, user, profile } = await requireOnboardedUser();
  const offers = await listOffers(supabase, user.id);
  if (offers.length === 0) {
    return (
      <EmptyState title="No offers yet">
        Record an offer on its application (the Offer section). Offers then line up here side by side, in their own currency and converted at rates you give.
      </EmptyState>
    );
  }
  const home = homeCurrency(offers);
  const rates = parseRates(sp, home);
  const foreign = [...new Set(offers.map((o) => o.currency).filter((c) => c !== home))].sort();
  const today = todayAsDay(profile.timezone, new Date(await requestTime())).slice(0, 10);

  const rows = offers.map((o) => {
    const app = firstOf(o.application);
    const job = firstOf(app?.job);
    const employer = app?.employer_disclosed === false ? "Client not disclosed" : (firstOf(app?.employer)?.name ?? job?.company_name ?? "—");
    const totals = offerTotals({ ...o, base_amount: Number(o.base_amount) });
    return { o, app, job, employer, agency: firstOf(app?.agency)?.name ?? null, totals, home: convert(totals.recurring, o.currency, rates), homeFirst: convert(totals.firstYear, o.currency, rates) };
  });
  const live = rows.filter((r) => r.o.status === "pending" || r.o.status === "negotiating");
  const best = Math.max(-Infinity, ...live.map((r) => r.home ?? -Infinity));

  return (
    <div className="space-y-8">
      {foreign.length > 0 && (
        <form className="flex flex-wrap items-end gap-3 rounded-md border border-border bg-card/50 p-3 text-sm" aria-label="Exchange rates">
          <p className="w-full text-muted-foreground">
            Totals are compared in {home}, the currency most of your offers use. JobFlow doesn&rsquo;t look rates up: type today&rsquo;s rate for each other currency.
            Nothing is saved; the rates stay in this page&rsquo;s address.
          </p>
          {foreign.map((c) => (
            <label key={c} className="flex flex-col gap-1 text-xs text-muted-foreground">
              1 {c} in {home}
              <Input name={`rate_${c}`} defaultValue={rates.get(c)?.toString() ?? ""} inputMode="decimal" className="h-9 w-32 bg-card" />
            </label>
          ))}
          <Button type="submit" variant="outline" size="sm">
            Compare
          </Button>
        </form>
      )}

      <div className="overflow-x-auto">
        <table className="w-full min-w-[48rem] border-collapse text-sm">
          <caption className="sr-only">Your offers compared</caption>
          <thead>
            <tr className="border-b border-border text-left text-xs text-muted-foreground">
              <th scope="col" className="py-2 pr-4 font-normal">Offer</th>
              <th scope="col" className="py-2 pr-4 text-right font-normal">Base per year</th>
              <th scope="col" className="py-2 pr-4 text-right font-normal">Bonus</th>
              <th scope="col" className="py-2 pr-4 text-right font-normal">Equity per year</th>
              <th scope="col" className="py-2 pr-4 text-right font-normal">Each year</th>
              <th scope="col" className="py-2 pr-4 text-right font-normal">First year</th>
              <th scope="col" className="py-2 pr-4 text-right font-normal">Each year in {home}</th>
              <th scope="col" className="py-2 font-normal">Terms</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const { o, totals } = r;
              const days = o.decision_deadline ? daysUntil(o.decision_deadline, today) : null;
              const closed = !(o.status === "pending" || o.status === "negotiating");
              return (
                <tr key={o.id} className={cn("border-b border-border align-top", closed && "text-muted-foreground")}>
                  <th scope="row" className="py-3 pr-4 text-left font-normal">
                    <Link href={`/applications/${o.application_id}#offer`} className="font-medium hover:underline hover:underline-offset-4">
                      {r.employer}
                    </Link>
                    <span className="block text-muted-foreground">
                      {r.job?.title}
                      {r.agency && ` · via ${r.agency}`}
                    </span>
                    <span className="block text-xs text-muted-foreground">
                      {OFFER_STATUS_LABELS[o.status as OfferStatus] ?? o.status}
                      {days !== null && !closed && (
                        <span className={days <= 3 ? "font-medium text-amber-ink" : undefined}> · {days < 0 ? "answer date passed" : days === 0 ? "answer today" : `answer in ${days} day${days === 1 ? "" : "s"}`}</span>
                      )}
                    </span>
                  </th>
                  <td className="py-3 pr-4 text-right tabular">
                    {formatMoney(totals.annualBase, o.currency)}
                    {totals.hourlyAssumed && <span className="block text-xs text-muted-foreground">at {HOURS_PER_YEAR} h a year</span>}
                  </td>
                  <td className="py-3 pr-4 text-right tabular">{o.bonus_amount !== null ? formatMoney(Number(o.bonus_amount), o.currency) : "—"}</td>
                  <td className="py-3 pr-4 text-right tabular">
                    {o.equity_annual_value !== null ? formatMoney(Number(o.equity_annual_value), o.currency) : "—"}
                    {o.equity_summary && <span className="block max-w-48 text-xs text-muted-foreground">{o.equity_summary}</span>}
                  </td>
                  <td className="py-3 pr-4 text-right font-medium tabular">{formatMoney(totals.recurring, o.currency)}</td>
                  <td className="py-3 pr-4 text-right tabular">{formatMoney(totals.firstYear, o.currency)}</td>
                  <td className="py-3 pr-4 text-right tabular">
                    {r.home === null ? (
                      <span className="text-xs text-muted-foreground">add a rate</span>
                    ) : (
                      <span className={cn(!closed && r.home === best && live.length > 1 && "font-medium text-brand-ink")}>
                        {formatMoney(r.home, home)}
                        {!closed && r.home === best && live.length > 1 && <span className="block text-xs">highest open offer</span>}
                      </span>
                    )}
                  </td>
                  <td className="py-3 text-muted-foreground">
                    {[
                      o.workplace_type && isOneOf(WORKPLACE_TYPES, o.workplace_type) ? WORKPLACE_LABELS[o.workplace_type] : null,
                      o.location,
                      o.employment_type && isOneOf(EMPLOYMENT_TYPES, o.employment_type) ? EMPLOYMENT_LABELS[o.employment_type] : null,
                      o.start_date && `starts ${formatDay(o.start_date)}`,
                    ]
                      .filter(Boolean)
                      .join(" · ") || "—"}
                    {o.benefits && <span className="block max-w-64 text-xs">{o.benefits}</span>}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-muted-foreground">
        “Each year” is base, target bonus and your own yearly equity estimate; “first year” adds the signing bonus. Equity you didn&rsquo;t value counts as nothing, so
        read its terms. Taxes, contractor costs and cost of living are not included.
      </p>
    </div>
  );
}

export default function OffersPage(props: PageProps<"/offers">) {
  return (
    <>
      <PageHeader title="Offers" description="Your offers side by side, as you recorded them on each application." />
      <PageBody>
        <Suspense fallback={<ListSkeleton />}>
          <Comparison {...props} />
        </Suspense>
      </PageBody>
    </>
  );
}
