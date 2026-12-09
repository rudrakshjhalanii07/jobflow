import Link from "next/link";
import { Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  JOB_SOURCES,
  RELEVANCE,
  RELEVANCE_LABELS,
  SOURCE_LABELS,
  TRIAGE_LABELS,
  TRIAGE_STATUSES,
  WORKPLACE_LABELS,
  WORKPLACE_TYPES,
} from "@/lib/domain";
import type { JobFilters } from "@/lib/jobs/queries";

const selectClass =
  "h-9 rounded-md border border-input bg-card px-2.5 text-sm text-foreground outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/40";

function Select({
  name,
  label,
  value,
  options,
  allLabel,
}: {
  name: string;
  label: string;
  value?: string;
  options: { value: string; label: string }[];
  allLabel: string;
}) {
  return (
    <label className="flex flex-col gap-1 text-xs text-muted-foreground">
      {label}
      {/* Labelled implicitly by the wrapping <label>. ux-lint-disable-next-line select-without-label */}
      <select name={name} defaultValue={value ?? ""} className={selectClass}>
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

/** A plain GET form: filters live in the URL, so views can be bookmarked. */
export function JobFiltersForm({
  filters,
  action,
  hideStatus,
}: {
  filters: JobFilters;
  action: string;
  hideStatus?: boolean;
}) {
  const active = Object.entries(filters).some(([k, v]) => v && !(hideStatus && k === "status"));
  return (
    <form action={action} method="get" className="flex flex-wrap items-end gap-3">
      <label className="flex min-w-56 flex-1 flex-col gap-1 text-xs text-muted-foreground">
        Search
        <span className="relative">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
          <input
            name="q"
            type="search"
            defaultValue={filters.q ?? ""}
            placeholder="Title, company or location"
            className={`${selectClass} w-full pl-8`}
          />
        </span>
      </label>
      <Select
        name="relevance"
        label="Relevance"
        value={filters.relevance}
        allLabel="Any"
        options={RELEVANCE.map((r) => ({ value: r, label: RELEVANCE_LABELS[r] }))}
      />
      {!hideStatus && (
        <Select
          name="status"
          label="Status"
          value={filters.status}
          allLabel="New & shortlisted"
          options={TRIAGE_STATUSES.map((s) => ({ value: s, label: TRIAGE_LABELS[s] }))}
        />
      )}
      <Select
        name="workplace"
        label="Workplace"
        value={filters.workplace}
        allLabel="Any"
        options={WORKPLACE_TYPES.map((w) => ({ value: w, label: WORKPLACE_LABELS[w] }))}
      />
      <Select
        name="source"
        label="Source"
        value={filters.source}
        allLabel="Any"
        options={JOB_SOURCES.map((s) => ({ value: s, label: SOURCE_LABELS[s] }))}
      />
      <div className="flex gap-2">
        <Button type="submit" variant="secondary" className="h-9">
          Apply
        </Button>
        {active && (
          <Button variant="ghost" className="h-9" render={<Link href={action} />}>
            Clear
          </Button>
        )}
      </div>
    </form>
  );
}
