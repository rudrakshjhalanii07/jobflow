import Link from "next/link";
import { APPLICATION_DATE_LABELS, type ApplicationDateKind, type FollowUpBucket } from "@/lib/applications/schema";
import type { FollowUpItem } from "@/lib/applications/queries";
import { absoluteDate } from "@/lib/format";
import { cn } from "@/lib/utils";
import { FollowUpDone } from "./follow-up-done";

const first = <T,>(v: T | T[] | null | undefined): T | undefined => (Array.isArray(v) ? v[0] : (v ?? undefined));

export const BUCKET_LABELS: Record<FollowUpBucket, string> = { overdue: "Overdue", today: "Today", upcoming: "Upcoming" };

/** One row per pending interview or follow-up, linking to its application (or its outreach). */
export function FollowUpList({ items, timeZone, compact = false }: { items: FollowUpItem[]; timeZone: string | null; compact?: boolean }) {
  return (
    <ul className="divide-y divide-border border-y border-border">
      {items.map((r) => {
        const app = first(r.application);
        const job = first(app?.job);
        const status = first(app?.status);
        const outreach = first(r.outreach);
        const contact = first(outreach?.contact);
        const kind = r.kind === "outreach_follow_up" ? "Outreach follow-up" : (APPLICATION_DATE_LABELS[r.kind as ApplicationDateKind] ?? "Date");
        const href = app ? `/applications/${app.id}` : outreach ? `/outreach/${outreach.id}` : "/follow-ups";
        return (
          <li key={r.id} className="flex items-start justify-between gap-4 py-3">
            <div className="min-w-0 space-y-0.5">
              <p className="text-sm">
                <span className={cn("font-medium tabular", r.bucket === "overdue" && "text-destructive")}>{absoluteDate(r.due_at, timeZone)}</span>
                <span className="text-muted-foreground"> · {kind}</span>
              </p>
              <Link href={href} className="block truncate font-medium hover:underline hover:underline-offset-4">
                {r.title}
              </Link>
              <p className="truncate text-sm text-muted-foreground">
                {[job?.title, job?.company_name, status?.label, contact?.name && `to ${contact.name}`].filter(Boolean).join(" · ")}
              </p>
              {!compact && r.note && <p className="text-xs text-muted-foreground">{r.note}</p>}
            </div>
            <FollowUpDone reminderId={r.id} />
          </li>
        );
      })}
    </ul>
  );
}
