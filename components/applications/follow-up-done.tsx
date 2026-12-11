"use client";

import { useTransition } from "react";
import { Check } from "lucide-react";
import { toast } from "sonner";
import { setApplicationDateDone } from "@/app/(app)/applications/actions";
import { Button } from "@/components/ui/button";

/** Marks one interview or follow-up done; it then leaves the list (reopen it from the application). */
export function FollowUpDone({ reminderId }: { reminderId: string }) {
  const [pending, start] = useTransition();
  return (
    <Button
      variant="outline"
      size="sm"
      disabled={pending}
      onClick={() =>
        start(async () => {
          const r = await setApplicationDateDone(reminderId, true);
          if (r.error) toast.error(r.error);
          else toast.success("Marked done");
        })
      }
    >
      <Check /> Done
    </Button>
  );
}
