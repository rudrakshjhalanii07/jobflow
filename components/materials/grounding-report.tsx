import { CircleAlert, CircleCheck, TriangleAlert } from "lucide-react";
import type { Grounding } from "@/lib/materials/grounding";
import { cn } from "@/lib/utils";

/** What the grounding check found, in plain words. Blocking items first. */
export function GroundingReport({ grounding, className }: { grounding: Grounding | null; className?: string }) {
  if (!grounding) {
    return <p className={cn("text-xs text-muted-foreground", className)}>Not checked yet. Save to check it against your experience library.</p>;
  }
  const blocks = grounding.issues.filter((i) => i.level === "block");
  const warns = grounding.issues.filter((i) => i.level === "warn");
  if (!blocks.length && !warns.length) {
    return (
      <p className={cn("flex items-center gap-1.5 text-xs text-brand-ink", className)} role="status">
        <CircleCheck className="size-3.5" aria-hidden /> Everything traces to your experience library or profile.
      </p>
    );
  }
  return (
    <div className={cn("space-y-1.5 text-xs", className)} role="status" aria-label="Grounding check">
      {blocks.length > 0 && (
        <ul className="space-y-1">
          {blocks.map((i) => (
            <li key={`${i.kind}:${i.text}`} className="flex gap-1.5 text-destructive">
              <CircleAlert className="mt-px size-3.5 shrink-0" aria-hidden />
              <span>{i.message}</span>
            </li>
          ))}
        </ul>
      )}
      {warns.length > 0 && (
        <ul className="space-y-1">
          {warns.map((i) => (
            <li key={`${i.kind}:${i.text}`} className="flex gap-1.5 text-amber-ink">
              <TriangleAlert className="mt-px size-3.5 shrink-0" aria-hidden />
              <span>{i.message}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function ApprovalBadge({ status }: { status: string }) {
  return status === "approved" ? (
    <span className="inline-flex items-center gap-1 rounded-full bg-brand-wash px-2 py-0.5 text-xs font-medium text-brand-ink">
      <CircleCheck className="size-3" aria-hidden /> Approved
    </span>
  ) : (
    <span className="inline-flex items-center rounded-full bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground">Draft</span>
  );
}
