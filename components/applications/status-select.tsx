"use client";

import { useTransition } from "react";
import { moveWithCheck } from "./move-with-check";
import { cn } from "@/lib/utils";

export type StatusOption = { id: string; label: string; is_closed: boolean };

/**
 * Changes an application's status. Every change is logged by the database;
 * moving into Applied warns first about a possible repeat application.
 */
export function StatusSelect({
  applicationId,
  statusId,
  statuses,
  label = "Status",
  className,
  onMoved,
}: {
  applicationId: string;
  statusId: string;
  statuses: StatusOption[];
  label?: string;
  className?: string;
  onMoved?: (statusId: string) => void;
}) {
  const [pending, start] = useTransition();
  const open = statuses.filter((s) => !s.is_closed);
  const closed = statuses.filter((s) => s.is_closed);
  return (
    <select
      aria-label={label}
      value={statusId}
      disabled={pending}
      className={cn(
        "h-8 rounded-md border border-input bg-card px-2 text-sm text-foreground outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/40 disabled:opacity-60",
        className,
      )}
      onChange={(e) => {
        const next = e.target.value;
        const to = statuses.find((s) => s.id === next)?.label ?? "the new status";
        onMoved?.(next);
        start(() =>
          moveWithCheck({
            applicationId,
            statusId: next,
            toLabel: to,
            revert: () => onMoved?.(statusId),
            reapply: () => onMoved?.(next),
          }),
        );
      }}
    >
      <optgroup label="In progress">
        {open.map((s) => (
          <option key={s.id} value={s.id}>
            {s.label}
          </option>
        ))}
      </optgroup>
      {closed.length > 0 && (
        <optgroup label="Closed">
          {closed.map((s) => (
            <option key={s.id} value={s.id}>
              {s.label}
            </option>
          ))}
        </optgroup>
      )}
    </select>
  );
}
