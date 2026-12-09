import { RELEVANCE_LABELS, type Relevance } from "@/lib/domain";
import { cn } from "@/lib/utils";

const DOT: Record<Relevance, string> = {
  highly_relevant: "bg-brand",
  relevant: "bg-brand/45 ring-1 ring-brand/60",
  review: "bg-transparent ring-1 ring-amber-ink/70",
  irrelevant: "bg-muted-foreground/30",
};
const TEXT: Record<Relevance, string> = {
  highly_relevant: "text-brand-ink",
  relevant: "text-brand-ink",
  review: "text-amber-ink",
  irrelevant: "text-muted-foreground",
};

export function RelevanceMark({
  relevance,
  overridden,
  className,
}: {
  relevance: Relevance | null;
  overridden?: boolean;
  className?: string;
}) {
  if (!relevance) {
    return <span className={cn("text-xs text-muted-foreground", className)}>Not matched yet</span>;
  }
  return (
    <span className={cn("inline-flex items-center gap-1.5 text-xs font-medium", TEXT[relevance], className)}>
      <span aria-hidden className={cn("size-2 rounded-full", DOT[relevance])} />
      {RELEVANCE_LABELS[relevance]}
      {overridden && <span className="font-normal text-muted-foreground">(set by you)</span>}
    </span>
  );
}
