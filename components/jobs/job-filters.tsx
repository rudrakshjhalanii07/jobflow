import Link from "next/link";
import { Search, SlidersHorizontal } from "lucide-react";
import { fieldClass, HiddenParams } from "@/components/list/list-controls";
import { Button } from "@/components/ui/button";
import {
  ELIGIBILITY,
  ELIGIBILITY_LABELS,
  EMPLOYMENT_LABELS,
  EMPLOYMENT_TYPES,
  JOB_SOURCES,
  RELEVANCE,
  RELEVANCE_LABELS,
  ROUTES,
  SOURCE_LABELS,
  TRIAGE_LABELS,
  TRIAGE_STATUSES,
  WORKPLACE_LABELS,
  WORKPLACE_TYPES,
} from "@/lib/domain";
import { cityBySlug, type City } from "@/lib/jobs/cities";
import { MAX_TECH_FILTERS, POSTED_LABELS, POSTED_WITHIN, type JobFilters } from "@/lib/jobs/filters";
import { cn } from "@/lib/utils";
import { routeLabel } from "./eligibility";

function Select({
  name,
  label,
  value,
  options,
  allLabel,
  className,
}: {
  name: string;
  label: string;
  value?: string;
  options: { value: string; label: string }[];
  allLabel: string;
  className?: string;
}) {
  return (
    <label className={cn("flex flex-col gap-1 text-xs text-muted-foreground", className)}>
      {label}
      {/* Labelled implicitly by the wrapping <label>. ux-lint-disable-next-line select-without-label */}
      <select name={name} aria-label={label} defaultValue={value ?? ""} className={fieldClass}>
        <option value="">{allLabel}</option>
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </label>
  );
}

function NumberField({ name, label, value, hint, step }: { name: string; label: string; value?: number; hint: string; step?: string }) {
  return (
    <label className="flex flex-col gap-1 text-xs text-muted-foreground">
      {label}
      <input name={name} aria-label={label} type="number" min={0} step={step ?? "1"} inputMode="decimal" defaultValue={value ?? ""} className={cn(fieldClass, "w-36")} />
      <span className="text-[0.7rem]">{hint}</span>
    </label>
  );
}

/** Cities your jobs name, India first; a metro includes its satellite towns. */
function CitySelect({ value, cities }: { value?: string; cities: { india: City[]; elsewhere: City[] } }) {
  const listed = [...cities.india, ...cities.elsewhere].some((c) => c.slug === value);
  const chosen = value && !listed ? cityBySlug(value) : null;
  return (
    <label className="flex flex-col gap-1 text-xs text-muted-foreground">
      City
      {/* Labelled implicitly by the wrapping <label>. ux-lint-disable-next-line select-without-label */}
      <select name="city" aria-label="City" defaultValue={value ?? ""} className={fieldClass}>
        <option value="">Any</option>
        {chosen && <option value={chosen.slug}>{chosen.name}</option>}
        {cities.india.length > 0 && (
          <optgroup label="India">
            {cities.india.map((c) => (
              <option key={c.slug} value={c.slug}>
                {c.name}
              </option>
            ))}
          </optgroup>
        )}
        {cities.elsewhere.length > 0 && (
          <optgroup label="Elsewhere">
            {cities.elsewhere.map((c) => (
              <option key={c.slug} value={c.slug}>
                {c.name}
              </option>
            ))}
          </optgroup>
        )}
      </select>
    </label>
  );
}

export type FilterOptions = {
  companies: { id: string; name: string }[];
  technologies: { slug: string; label: string }[];
  cities: { india: City[]; elsewhere: City[] };
};

/**
 * A plain GET form: filters live in the URL, so every view can be bookmarked
 * and the list and table share them. Sort, view and page size ride along as
 * hidden inputs; applying filters returns to page 1.
 */
export function JobFiltersForm({
  filters,
  action,
  hideStatus,
  keep,
  options,
  homeCountry,
  defaults,
}: {
  filters: JobFilters;
  action: string;
  hideStatus?: boolean;
  keep: Record<string, string | string[] | undefined>;
  options: FilterOptions;
  /** The owner's country, to name the "in your country" route. */
  homeCountry?: string | null;
  /** What "no choice" means for relevance, eligibility and route (Discover's default view). */
  defaults?: { relevance: string; elig: string; route: string };
}) {
  const more = [filters.employment, filters.exp, filters.salary, filters.currency, filters.tech?.length, filters.posted, filters.company, filters.source];
  const moreActive = more.filter(Boolean).length;
  const active = Object.entries(filters).some(([k, v]) => v !== undefined && k !== "show" && !(hideStatus && k === "status"));
  const selectedTech = filters.tech ?? [];
  const techOptions = [
    ...options.technologies,
    ...selectedTech.filter((s) => !options.technologies.some((t) => t.slug === s)).map((slug) => ({ slug, label: slug })),
  ];
  const techSlots = selectedTech.length < MAX_TECH_FILTERS ? [...selectedTech, ""] : selectedTech;

  return (
    <form action={action} method="get" className="space-y-3" aria-label="Filter jobs">
      <HiddenParams params={keep} omit={["page"]} />
      <div className="flex flex-wrap items-end gap-3">
        <label className="flex min-w-56 flex-1 flex-col gap-1 text-xs text-muted-foreground">
          Search
          <span className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
            <input name="q" aria-label="Search" type="search" defaultValue={filters.q ?? ""} placeholder="Title, company or location" className={cn(fieldClass, "w-full pl-8")} />
          </span>
        </label>
        <Select name="relevance" label="Relevance" value={filters.relevance} allLabel={defaults?.relevance ?? "Any"} options={RELEVANCE.map((r) => ({ value: r, label: RELEVANCE_LABELS[r] }))} />
        <Select
          name="elig"
          label="Eligibility"
          value={filters.elig}
          allLabel={defaults?.elig ?? "Any"}
          options={[...ELIGIBILITY.map((e) => ({ value: e, label: ELIGIBILITY_LABELS[e] })), { value: "unchecked", label: "Not checked" }]}
        />
        <Select name="route" label="Route" value={filters.route} allLabel={defaults?.route ?? "Any"} options={ROUTES.map((r) => ({ value: r, label: routeLabel(r, homeCountry) }))} />
        {!hideStatus && (
          <Select
            name="status"
            label="Status"
            value={filters.status === "active" ? undefined : filters.status}
            allLabel="New & shortlisted"
            options={[...TRIAGE_STATUSES.map((s) => ({ value: s, label: TRIAGE_LABELS[s] })), { value: "all", label: "Everything" }]}
          />
        )}
        <Select name="workplace" label="Workplace" value={filters.workplace} allLabel="Any" options={WORKPLACE_TYPES.map((w) => ({ value: w, label: WORKPLACE_LABELS[w] }))} />
        <CitySelect value={filters.city} cities={options.cities} />
        <div className="flex gap-2">
          <Button type="submit" variant="secondary" className="h-9">
            Apply
          </Button>
          {active && (
            <Button variant="ghost" className="h-9" render={<Link href={keep.show ? `${action}?show=${keep.show}` : action} />}>
              Clear
            </Button>
          )}
        </div>
      </div>

      <details className="group rounded-md border border-border bg-card/40" open={moreActive > 0}>
        <summary className="flex cursor-pointer list-none items-center gap-2 px-3 py-2 text-sm text-muted-foreground hover:text-foreground [&::-webkit-details-marker]:hidden">
          <SlidersHorizontal className="size-4" />
          More filters
          {moreActive > 0 && <span className="rounded bg-brand-wash px-1.5 text-xs text-brand-ink tabular">{moreActive} on</span>}
        </summary>
        <div className="flex flex-wrap items-start gap-x-4 gap-y-3 border-t border-border px-3 py-3">
          <Select name="employment" label="Employment" value={filters.employment} allLabel="Any" options={EMPLOYMENT_TYPES.map((e) => ({ value: e, label: EMPLOYMENT_LABELS[e] }))} />
          <NumberField name="exp" label="Your experience (yrs)" value={filters.exp} step="0.5" hint="Jobs whose range fits it" />
          <div className="flex gap-2">
            <NumberField name="salary" label="Minimum pay" value={filters.salary} hint="Top of range reaches it" />
            <label className="flex flex-col gap-1 text-xs text-muted-foreground">
              Currency
              <input name="currency" aria-label="Currency" maxLength={3} defaultValue={filters.currency ?? ""} placeholder="Any" className={cn(fieldClass, "w-20 uppercase")} />
              <span className="text-[0.7rem]">e.g. INR, USD</span>
            </label>
          </div>
          <Select name="posted" label="Date posted" value={filters.posted} allLabel="Any time" options={POSTED_WITHIN.map((p) => ({ value: p, label: POSTED_LABELS[p] }))} />
          <Select name="company" label="Company" value={filters.company} allLabel="Any" options={options.companies.map((c) => ({ value: c.id, label: c.name }))} />
          <Select name="source" label="Source" value={filters.source} allLabel="Any" options={JOB_SOURCES.map((s) => ({ value: s, label: SOURCE_LABELS[s] }))} />
          <fieldset className="flex flex-col gap-1">
            <legend className="mb-1 text-xs text-muted-foreground">Technologies (all of)</legend>
            <div className="flex flex-wrap gap-2">
              {techSlots.map((slug, i) => (
                <label key={`${slug}-${i}`}>
                  {/* Named by aria-label. ux-lint-disable-next-line select-without-label */}
                  <select name="tech" aria-label={slug ? `Technology ${i + 1}` : "Add a technology"} defaultValue={slug} className={fieldClass}>
                    <option value="">{slug ? "Remove" : techOptions.length ? "Add…" : "No technologies yet"}</option>
                    {techOptions.map((t) => (
                      <option key={t.slug} value={t.slug}>
                        {t.label}
                      </option>
                    ))}
                  </select>
                </label>
              ))}
            </div>
          </fieldset>
        </div>
      </details>
    </form>
  );
}
