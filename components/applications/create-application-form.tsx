"use client";

import Link from "next/link";
import { useActionState } from "react";
import { Briefcase } from "lucide-react";
import { createApplication, type CreateApplicationState } from "@/app/(app)/applications/actions";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import type { StatusOption } from "./status-select";

const fieldClass =
  "h-9 w-full rounded-md border border-input bg-card px-2.5 text-sm text-foreground outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/40";

/**
 * Turns a job into an application. Nothing else creates one: shortlisting,
 * collecting or matching a job never does.
 */
export function CreateApplicationForm({ jobId, statuses }: { jobId: string; statuses: StatusOption[] }) {
  const [state, action, pending] = useActionState<CreateApplicationState, FormData>(createApplication, {});
  const open = statuses.filter((s) => !s.is_closed);
  const preparing = open[0]?.id ?? statuses[0]?.id;
  return (
    <form action={action} className="space-y-3" aria-label="Create application">
      <input type="hidden" name="jobId" value={jobId} />
      <p className="text-muted-foreground">Track this job in your pipeline. Nothing is sent anywhere.</p>
      <div className="space-y-1.5">
        <Label htmlFor="app-status">Start in</Label>
        <select id="app-status" name="statusId" defaultValue={preparing} className={fieldClass}>
          {statuses.map((s) => (
            <option key={s.id} value={s.id}>
              {s.label}
            </option>
          ))}
        </select>
        {state.fieldErrors?.statusId && <p className="text-xs text-destructive">{state.fieldErrors.statusId}</p>}
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="app-applied">Date applied</Label>
        <input id="app-applied" name="appliedAt" type="date" className={fieldClass} aria-describedby="app-applied-hint" />
        <p id="app-applied-hint" className="text-xs text-muted-foreground">
          Optional. Moving to Applied fills in today if empty.
        </p>
        {state.fieldErrors?.appliedAt && <p className="text-xs text-destructive">{state.fieldErrors.appliedAt}</p>}
      </div>
      {state.error && (
        <p role="alert" className="text-sm text-destructive">
          {state.error}{" "}
          {state.existingId && (
            <Link href={`/applications/${state.existingId}`} className="underline underline-offset-4">
              Open it
            </Link>
          )}
        </p>
      )}
      <Button type="submit" disabled={pending} className="w-full">
        <Briefcase /> {pending ? "Creating…" : "Create application"}
      </Button>
    </form>
  );
}
