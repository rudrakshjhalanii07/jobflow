import Link from "next/link";
import type { ReactNode } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { listHref, PAGE_SIZES, type PageInfo } from "@/lib/list-params";
import { cn } from "@/lib/utils";
import { SubmitOnChange } from "./submit-on-change";

export const fieldClass =
  "h-9 rounded-md border border-input bg-card px-2.5 text-sm text-foreground outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/40";

type Params = Record<string, string | string[] | undefined>;

/** Hidden inputs that carry the rest of the list state through a GET form. */
export function HiddenParams({ params, omit }: { params: Params; omit: string[] }) {
  return (
    <>
      {Object.entries(params).flatMap(([k, v]) => {
        if (omit.includes(k) || v === undefined || v === "") return [];
        return (Array.isArray(v) ? v : [v]).map((item, i) => <input key={`${k}-${i}`} type="hidden" name={k} value={item} />);
      })}
    </>
  );
}

/** "Showing 26–50 of 120" */
export function ResultSummary({ page, noun }: { page: PageInfo; noun: [string, string] }) {
  const [one, many] = noun;
  if (page.total === 0) return <>No {many}</>;
  const label = page.total === 1 ? `1 ${one}` : `${page.total.toLocaleString("en")} ${many}`;
  if (page.pageCount === 1) return <>{label}</>;
  return (
    <>
      {label}, showing {page.from.toLocaleString("en")}–{page.to.toLocaleString("en")}
    </>
  );
}

export function ViewSwitch({
  basePath,
  params,
  current,
  options,
}: {
  basePath: string;
  params: Params;
  current: string;
  options: { value: string | undefined; label: string; icon: ReactNode; key: string }[];
}) {
  return (
    <div role="group" aria-label="View" className="inline-flex rounded-md border border-border bg-card p-0.5">
      {options.map((o) => {
        const active = o.key === current;
        return (
          <Link
            key={o.key}
            href={listHref(basePath, params, { view: o.value, page: params.page })}
            aria-current={active ? "page" : undefined}
            className={cn(
              "inline-flex h-7 items-center gap-1.5 rounded px-2.5 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground",
              active && "bg-muted text-foreground",
            )}
          >
            {o.icon}
            {o.label}
          </Link>
        );
      })}
    </div>
  );
}

export function SortSelect({
  action,
  params,
  value,
  options,
}: {
  action: string;
  params: Params;
  value: string;
  options: { value: string; label: string }[];
}) {
  return (
    <form action={action} method="get" className="flex items-center gap-2">
      <HiddenParams params={params} omit={["sort", "page"]} />
      <label className="flex items-center gap-2 text-xs text-muted-foreground">
        Sort
        <SubmitOnChange name="sort" aria-label="Sort" defaultValue={value} className={cn(fieldClass, "h-8")}>
          {options.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </SubmitOnChange>
      </label>
      <noscript>
        <Button type="submit" variant="ghost" size="sm">
          Sort
        </Button>
      </noscript>
    </form>
  );
}

export function Pagination({ basePath, params, page }: { basePath: string; params: Params; page: PageInfo }) {
  if (page.total === 0) return null;
  const prev = page.page > 1 ? listHref(basePath, params, { page: String(Math.min(page.page - 1, page.pageCount)) }) : null;
  const next = page.page < page.pageCount ? listHref(basePath, params, { page: String(page.page + 1) }) : null;
  return (
    <nav aria-label="Pagination" className="flex flex-wrap items-center justify-between gap-4 border-t border-border pt-4 text-sm">
      <form action={basePath} method="get" className="flex items-center gap-2">
        <HiddenParams params={params} omit={["per", "page"]} />
        <label className="flex items-center gap-2 text-xs text-muted-foreground">
          Per page
          <SubmitOnChange name="per" aria-label="Per page" defaultValue={String(page.perPage)} className={cn(fieldClass, "h-8")}>
            {PAGE_SIZES.map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </SubmitOnChange>
        </label>
      </form>
      <div className="flex items-center gap-2">
        <span className="text-muted-foreground tabular" aria-live="polite">
          Page {Math.min(page.page, page.pageCount)} of {page.pageCount}
        </span>
        {prev ? (
          <Button variant="outline" size="sm" render={<Link href={prev} rel="prev" />}>
            <ChevronLeft /> Previous
          </Button>
        ) : (
          <Button variant="outline" size="sm" disabled>
            <ChevronLeft /> Previous
          </Button>
        )}
        {next ? (
          <Button variant="outline" size="sm" render={<Link href={next} rel="next" />}>
            Next <ChevronRight />
          </Button>
        ) : (
          <Button variant="outline" size="sm" disabled>
            Next <ChevronRight />
          </Button>
        )}
      </div>
    </nav>
  );
}

/** Shown when the URL asks for a page past the end (after a filter or deletion shrank the list). */
export function PastLastPage({ basePath, params, page }: { basePath: string; params: Params; page: PageInfo }) {
  return (
    <div className="rounded-lg border border-dashed border-border px-6 py-10 text-center text-sm">
      <p className="font-heading text-xl">There are only {page.pageCount} page{page.pageCount === 1 ? "" : "s"}</p>
      <p className="mt-2 text-muted-foreground">The list got shorter since this link was made.</p>
      <div className="mt-5 flex justify-center">
        <Button variant="outline" render={<Link href={listHref(basePath, params, { page: String(page.pageCount) })} />}>
          Go to page {page.pageCount}
        </Button>
      </div>
    </div>
  );
}
