"use client";

import { useTransition } from "react";
import { Briefcase } from "lucide-react";
import { toast } from "sonner";
import { startApplications } from "@/app/(app)/applications/actions";
import { Button } from "@/components/ui/button";

function summary(r: { created?: number; existing?: number }) {
  const parts = [];
  if (r.created) parts.push(`${r.created} application${r.created === 1 ? "" : "s"} started in Interested`);
  if (r.existing) parts.push(`${r.existing} already in your pipeline`);
  return parts.join(", ") || "Nothing to start";
}

/**
 * Starts applications for shortlisted jobs, in Interested. Nothing is sent
 * anywhere: it only adds them to your pipeline.
 */
export function StartApplications({ jobIds, label, size = "sm", variant = "outline" }: {
  jobIds: string[];
  label?: string;
  size?: "sm" | "default";
  variant?: "outline" | "default";
}) {
  const [pending, start] = useTransition();
  return (
    <Button
      variant={variant}
      size={size}
      disabled={pending || jobIds.length === 0}
      onClick={() =>
        start(async () => {
          const r = await startApplications(jobIds);
          if (r.error) toast.error(r.error);
          else toast.success(summary(r));
        })
      }
    >
      <Briefcase /> {pending ? "Starting…" : (label ?? "Start application")}
    </Button>
  );
}
