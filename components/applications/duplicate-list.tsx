import Link from "next/link";
import { cn } from "@/lib/utils";

export type DuplicateItem = {
  jobId: string;
  title: string;
  companyName: string;
  level: string;
  reasons: string[];
  applicationId: string | null;
  status: string | null;
  /** Extra line, e.g. where the job was found and whether an agency posted it. */
  note?: string | null;
};

/** Jobs that may be the same opening, each with why and where it stands. Nothing is merged. */
export function DuplicateList({ items, className }: { items: DuplicateItem[]; className?: string }) {
  return (
    <ul className={cn("divide-y divide-border border-y border-border text-sm", className)} aria-label="Possible duplicates">
      {items.map((d) => (
        <li key={d.jobId} className="space-y-0.5 py-2">
          <p>
            <span className={cn("mr-2 inline-flex h-5 items-center rounded px-1.5 text-xs", d.level === "likely" ? "bg-amber-wash text-amber-ink" : "bg-muted text-muted-foreground")}>
              {d.level === "likely" ? "Likely same" : "Possibly same"}
            </span>
            <Link href={`/jobs/${d.jobId}`} className="font-medium underline-offset-4 hover:underline">
              {d.title}
            </Link>
            <span className="text-muted-foreground"> · {d.companyName}</span>
          </p>
          <p className="text-xs text-muted-foreground">{d.reasons.join(" · ")}</p>
          {d.note && <p className="text-xs text-muted-foreground">{d.note}</p>}
          {d.applicationId && (
            <p className="text-xs">
              <Link href={`/applications/${d.applicationId}`} className="underline underline-offset-4">
                Your application
              </Link>
              {d.status && <span className="text-muted-foreground">: {d.status}</span>}
            </p>
          )}
        </li>
      ))}
    </ul>
  );
}
