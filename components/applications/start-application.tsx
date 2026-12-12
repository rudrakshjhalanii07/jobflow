"use client";

import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { Briefcase } from "lucide-react";
import { toast } from "sonner";
import { startApplications } from "@/app/(app)/applications/actions";
import { Button } from "@/components/ui/button";

function summary(r: { created?: number; existing?: number }) {
  const parts = [];
  if (r.created) parts.push(`${r.created} application${r.created === 1 ? "" : "s"} started in Interested`);
  if (r.existing) parts.push(`${r.existing} already in your pipeline`);
  return parts.join(", ");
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
  const router = useRouter();
  return (
    <Button
      variant={variant}
      size={size}
      disabled={pending || jobIds.length === 0}
      onClick={() =>
        start(async () => {
          const r = await startApplications(jobIds);
          if (r.error) toast.error(r.error);
          const held = r.held ?? [];
          if (!r.error && (summary(r) || !held.length)) toast.success(summary(r) || "Nothing to start");
          if (held.length)
            toast.warning(`${held.length === 1 ? `“${held[0].title}” was` : `${held.length} jobs were`} held back`, {
              description: "It may be the same opening as an application you already have. Open the job to compare, and start it there if it's different.",
              duration: 15_000,
              action: held.length === 1 ? { label: "Open job", onClick: () => router.push(`/jobs/${held[0].jobId}`) } : undefined,
            });
        })
      }
    >
      <Briefcase /> {pending ? "Starting…" : (label ?? "Start application")}
    </Button>
  );
}
