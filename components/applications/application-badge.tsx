import Link from "next/link";
import { Briefcase } from "lucide-react";
import { cn } from "@/lib/utils";

/** Marks a job that already has an application, linking to it. */
export function ApplicationBadge({
  application,
  className,
}: {
  application: { id: string; application_statuses: { label: string; is_closed: boolean } | { label: string; is_closed: boolean }[] | null } | null;
  className?: string;
}) {
  if (!application) return null;
  const status = Array.isArray(application.application_statuses) ? application.application_statuses[0] : application.application_statuses;
  return (
    <Link
      href={`/applications/${application.id}`}
      className={cn(
        "inline-flex h-6 items-center gap-1 rounded px-2 text-xs font-medium",
        status?.is_closed ? "bg-muted text-muted-foreground" : "bg-brand-wash text-brand-ink",
        "hover:underline hover:underline-offset-4",
        className,
      )}
    >
      <Briefcase className="size-3" />
      {status?.label ?? "Application"}
    </Link>
  );
}
