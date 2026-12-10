import { ELIGIBILITY, ELIGIBILITY_LABELS, type Eligibility } from "@/lib/domain";
import { cn } from "@/lib/utils";

const STYLE: Record<Eligibility, string> = {
  eligible: "text-brand-ink",
  likely: "text-brand-ink",
  unclear: "text-amber-ink",
  not_eligible: "text-muted-foreground",
};
const MARK: Record<Eligibility, string> = {
  eligible: "bg-brand",
  likely: "bg-brand/45 ring-1 ring-brand/60",
  unclear: "bg-transparent ring-1 ring-amber-ink/70",
  not_eligible: "bg-muted-foreground/30",
};

export function asEligibility(v: string | null | undefined): Eligibility | null {
  return (ELIGIBILITY as readonly string[]).includes(v ?? "") ? (v as Eligibility) : null;
}

/**
 * Whether the owner can take the job. Nothing is shown until eligibility is
 * checked; the first reason is the tooltip, the job page lists them all.
 */
export function EligibilityMark({
  eligibility,
  overridden,
  reason,
  className,
}: {
  eligibility: Eligibility | null;
  overridden?: boolean;
  reason?: string | null;
  className?: string;
}) {
  if (!eligibility) return null;
  return (
    <span className={cn("inline-flex items-center gap-1.5 text-xs font-medium", className)} title={reason ?? undefined}>
      <span aria-hidden className={cn("size-2 rotate-45 rounded-[1px]", MARK[eligibility])} />
      <span className={STYLE[eligibility]}>{ELIGIBILITY_LABELS[eligibility]}</span>
      {overridden && <span className="font-normal text-muted-foreground">(set by you)</span>}
    </span>
  );
}
