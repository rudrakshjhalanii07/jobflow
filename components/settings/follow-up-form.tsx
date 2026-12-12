"use client";

import { useActionState } from "react";
import { toast } from "sonner";
import { saveFollowUpSettings } from "@/app/(app)/applications/actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { FOLLOW_UP_HOUR, FOLLOW_UP_MAX_DAYS } from "@/lib/applications/schema";

export function FollowUpForm({ afterApplyDays, afterOutreachDays }: { afterApplyDays: number; afterOutreachDays: number }) {
  const [state, action, pending] = useActionState(async (prev: Awaited<ReturnType<typeof saveFollowUpSettings>>, formData: FormData) => {
    const result = await saveFollowUpSettings(prev, formData);
    if (result.ok) toast.success("Follow-up timing saved");
    else if (result.error) toast.error(result.error);
    return result;
  }, {});
  return (
    <form action={action} className="flex flex-wrap items-end gap-3" aria-label="Automatic follow-ups">
      <div className="space-y-1.5">
        <Label htmlFor="afterApplyDays">Follow up after applying (days)</Label>
        <Input
          id="afterApplyDays"
          name="afterApplyDays"
          type="number"
          min={0}
          max={FOLLOW_UP_MAX_DAYS}
          step={1}
          defaultValue={afterApplyDays}
          aria-describedby="afterApplyDays-hint"
          aria-invalid={Boolean(state.fieldErrors?.afterApplyDays)}
          className="w-28 bg-card"
        />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="afterOutreachDays">Follow up after an email (days)</Label>
        <Input
          id="afterOutreachDays"
          name="afterOutreachDays"
          type="number"
          min={0}
          max={FOLLOW_UP_MAX_DAYS}
          step={1}
          defaultValue={afterOutreachDays}
          aria-describedby="afterApplyDays-hint"
          aria-invalid={Boolean(state.fieldErrors?.afterOutreachDays)}
          className="w-28 bg-card"
        />
      </div>
      <Button type="submit" variant="outline" disabled={pending}>
        {pending ? "Saving…" : "Save"}
      </Button>
      <p id="afterApplyDays-hint" className="basis-full text-xs text-muted-foreground">
        Moving an application to Applied adds a follow-up this many days later, at {FOLLOW_UP_HOUR}:00 your time. 0 turns it off. Closing an application (Rejected, Withdrawn…) dismisses its pending follow-ups. Sending an outreach email (marked by you, or seen sent from its Gmail draft) adds one the second number of days later; a reply dismisses it.
      </p>
    </form>
  );
}
