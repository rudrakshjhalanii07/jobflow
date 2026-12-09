"use client";

import { useTransition } from "react";
import { Archive, EyeOff, RotateCcw, Star } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { setTriageStatus } from "@/app/(app)/jobs/actions";
import { cn } from "@/lib/utils";

export function TriageButtons({ jobId, status, compact }: { jobId: string; status: string; compact?: boolean }) {
  const [pending, start] = useTransition();
  const run = (next: string, message: string) =>
    start(async () => {
      const r = await setTriageStatus(jobId, next);
      if (r?.error) toast.error(r.error);
      else toast.success(message);
    });

  const size = compact ? "icon-sm" : "sm";
  const label = (text: string) => (compact ? <span className="sr-only">{text}</span> : text);

  if (status === "archived" || status === "ignored") {
    return (
      <Button variant="ghost" size={compact ? "sm" : "sm"} disabled={pending} onClick={() => run("new", "Moved back to discovery")}>
        <RotateCcw /> Restore
      </Button>
    );
  }

  const shortlisted = status === "shortlisted";
  return (
    <div className="flex items-center gap-1">
      <Button
        variant={shortlisted ? "secondary" : "outline"}
        size={size}
        disabled={pending}
        aria-pressed={shortlisted}
        title={shortlisted ? "Remove from shortlist" : "Shortlist"}
        onClick={() => run(shortlisted ? "new" : "shortlisted", shortlisted ? "Removed from shortlist" : "Shortlisted")}
      >
        <Star className={cn(shortlisted && "fill-current text-brand-ink")} />
        {label(shortlisted ? "Shortlisted" : "Shortlist")}
      </Button>
      <Button variant="ghost" size={size} disabled={pending} title="Archive" onClick={() => run("archived", "Archived")}>
        <Archive />
        {label("Archive")}
      </Button>
      <Button variant="ghost" size={size} disabled={pending} title="Ignore" onClick={() => run("ignored", "Ignored")}>
        <EyeOff />
        {label("Ignore")}
      </Button>
    </div>
  );
}
