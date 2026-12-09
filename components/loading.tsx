import { Skeleton } from "@/components/ui/skeleton";

export function ListSkeleton({ rows = 4 }: { rows?: number }) {
  return (
    <div className="space-y-6" role="status" aria-busy="true" aria-label="Loading">
      <Skeleton className="h-9 w-full max-w-3xl" />
      <div className="divide-y divide-border border-y border-border">
        {Array.from({ length: rows }, (_, i) => (
          <div key={i} className="space-y-2.5 py-5">
            <Skeleton className="h-3 w-32" />
            <Skeleton className="h-5 w-2/3" />
            <Skeleton className="h-3.5 w-1/2" />
          </div>
        ))}
      </div>
    </div>
  );
}
