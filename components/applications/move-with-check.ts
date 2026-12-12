"use client";

import { toast } from "sonner";
import { moveApplication, type DuplicateWarning } from "@/app/(app)/applications/actions";

function describe(list: DuplicateWarning[]): string {
  const first = list[0];
  const more = list.length > 1 ? ` and ${list.length - 1} more` : "";
  return `You already applied to “${first.title}” at ${first.companyName}${first.status ? ` (${first.status})` : ""}${more}. ${first.reasons.join(", ")}.`;
}

/**
 * Moves an application, and when the server warns that you already applied
 * to what may be the same opening, undoes the optimistic move and offers
 * "Move anyway" (logged on the server).
 */
export async function moveWithCheck({
  applicationId,
  statusId,
  toLabel,
  revert,
  reapply,
}: {
  applicationId: string;
  statusId: string;
  toLabel: string;
  /** Put the card or select back where it was. */
  revert: () => void;
  /** Show the move again once confirmed. */
  reapply?: () => void;
}) {
  const r = await moveApplication(applicationId, statusId);
  if (r.error) {
    revert();
    toast.error(r.error);
    return;
  }
  if (r.duplicates?.length) {
    revert();
    toast.warning("This may be an opening you already applied to", {
      description: describe(r.duplicates),
      duration: 20_000,
      action: {
        label: "Move anyway",
        onClick: async () => {
          reapply?.();
          const again = await moveApplication(applicationId, statusId, true);
          if (again.error) {
            revert();
            toast.error(again.error);
          } else toast.success(`Moved to ${toLabel}`);
        },
      },
    });
    return;
  }
  toast.success(`Moved to ${toLabel}`);
}
