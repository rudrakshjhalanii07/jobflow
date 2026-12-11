"use client";

import { useTransition } from "react";
import { Ban, Check, Pause, Play } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { setSourceStatus } from "@/app/(app)/sources/actions";

const DONE: Record<string, string> = {
  approve: "Approved: collected from the next run",
  resume: "Resumed",
  pause: "Paused",
  reject: "Rejected: suggested again only with new evidence or different roles",
};

export function SourceActions({ id, status }: { id: string; status: string }) {
  const [pending, start] = useTransition();
  const run = (action: string) =>
    start(async () => {
      const r = await setSourceStatus(id, action);
      if (r?.error) toast.error(r.error);
      else toast.success(DONE[action]);
    });

  if (status === "review") {
    return (
      <div className="flex items-center gap-1">
        <Button size="sm" disabled={pending} onClick={() => run("approve")}>
          <Check /> Approve
        </Button>
        <Button size="sm" variant="ghost" disabled={pending} onClick={() => run("reject")}>
          <Ban /> Reject
        </Button>
      </div>
    );
  }
  if (status === "active") {
    return (
      <Button size="sm" variant="ghost" disabled={pending} onClick={() => run("pause")}>
        <Pause /> Pause
      </Button>
    );
  }
  if (status === "paused" || status === "dormant") {
    return (
      <Button size="sm" variant="ghost" disabled={pending} onClick={() => run("resume")}>
        <Play /> {status === "dormant" ? "Collect anyway" : "Resume"}
      </Button>
    );
  }
  return null;
}
