import { CircleSlash } from "lucide-react";
import { formatDay } from "@/lib/format";
import { cn } from "@/lib/utils";

/** Marks a posting that has gone from its board (`jobs.closed_at`). */
export function ClosedMark({ closedAt, className }: { closedAt: string | null; className?: string }) {
  if (!closedAt) return null;
  return (
    <span
      className={cn("inline-flex h-6 items-center gap-1 rounded bg-muted px-2 text-xs font-medium text-muted-foreground", className)}
      title={`Gone from its board since ${formatDay(closedAt)}`}
    >
      <CircleSlash className="size-3" />
      Closed
    </span>
  );
}
