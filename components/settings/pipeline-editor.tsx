"use client";

import { useState, useTransition } from "react";
import { ArrowDown, ArrowUp, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { createStatus, deleteStatus, moveStatus, renameStatus, setStatusClosed } from "@/app/(app)/applications/actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

export type PipelineStatus = { id: string; label: string; is_closed: boolean; system_key: string | null; inUse: number };

/** Edit the application pipeline. Every change is saved to the database at once. */
export function PipelineEditor({ statuses }: { statuses: PipelineStatus[] }) {
  const [pending, start] = useTransition();
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [newLabel, setNewLabel] = useState("");
  const [newClosed, setNewClosed] = useState(false);

  const run = (fn: () => Promise<{ error?: string }>, message: string, after?: () => void) =>
    start(async () => {
      const r = await fn();
      if (r.error) toast.error(r.error);
      else {
        toast.success(message);
        after?.();
      }
    });

  const saveLabel = (s: PipelineStatus) => {
    const next = (drafts[s.id] ?? s.label).trim();
    if (next === s.label) return;
    run(() => renameStatus(s.id, next), `Renamed to “${next}”`, () =>
      setDrafts((d) => Object.fromEntries(Object.entries(d).filter(([key]) => key !== s.id))),
    );
  };

  return (
    <div className="max-w-3xl space-y-5">
      <ol className="divide-y divide-border border-y border-border" aria-label="Pipeline statuses">
        {statuses.map((s, i) => (
          <li key={s.id} className="flex flex-wrap items-center gap-3 py-2.5">
            <span className="w-6 text-right text-xs text-muted-foreground tabular">{i + 1}</span>
            <Input
              aria-label={`Name of status ${i + 1}`}
              value={drafts[s.id] ?? s.label}
              maxLength={40}
              disabled={pending}
              onChange={(e) => setDrafts((d) => ({ ...d, [s.id]: e.target.value }))}
              onBlur={() => saveLabel(s)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  saveLabel(s);
                }
                if (e.key === "Escape") setDrafts((d) => ({ ...d, [s.id]: s.label }));
              }}
              className={cn("h-8 w-56 bg-card", s.is_closed && "text-muted-foreground")}
            />
            <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <input
                type="checkbox"
                checked={s.is_closed}
                disabled={pending}
                onChange={(e) => run(() => setStatusClosed(s.id, e.target.checked), e.target.checked ? `“${s.label}” now counts as closed` : `“${s.label}” now counts as in progress`)}
                className="size-4 accent-[var(--brand)]"
              />
              Closed
            </label>
            <span className="text-xs text-muted-foreground">
              {s.system_key ? "Default" : "Custom"}
              {s.inUse > 0 && ` · ${s.inUse} application${s.inUse === 1 ? "" : "s"}`}
            </span>
            <div className="ml-auto flex items-center gap-1">
              <Button variant="ghost" size="icon-sm" disabled={pending || i === 0} aria-label={`Move ${s.label} up`} onClick={() => run(() => moveStatus(s.id, "up"), "Order saved")}>
                <ArrowUp />
              </Button>
              <Button
                variant="ghost"
                size="icon-sm"
                disabled={pending || i === statuses.length - 1}
                aria-label={`Move ${s.label} down`}
                onClick={() => run(() => moveStatus(s.id, "down"), "Order saved")}
              >
                <ArrowDown />
              </Button>
              <Button
                variant="ghost"
                size="icon-sm"
                disabled={pending || Boolean(s.system_key) || s.inUse > 0}
                aria-label={`Delete ${s.label}`}
                title={s.system_key ? "Default statuses can be renamed, not deleted" : s.inUse > 0 ? "Move its applications first" : "Delete"}
                onClick={() => run(() => deleteStatus(s.id), `Deleted “${s.label}”`)}
              >
                <Trash2 />
              </Button>
            </div>
          </li>
        ))}
      </ol>

      <form
        className="flex flex-wrap items-end gap-3"
        aria-label="Add a status"
        onSubmit={(e) => {
          e.preventDefault();
          const label = newLabel.trim();
          if (!label) return;
          run(() => createStatus({ label, isClosed: newClosed }), `Added “${label}”`, () => {
            setNewLabel("");
            setNewClosed(false);
          });
        }}
      >
        <label className="flex flex-col gap-1 text-xs text-muted-foreground">
          New status
          <Input value={newLabel} onChange={(e) => setNewLabel(e.target.value)} maxLength={40} placeholder="e.g. Take-home task" className="h-9 w-56 bg-card" />
        </label>
        <label className="flex h-9 items-center gap-1.5 text-sm">
          <input type="checkbox" checked={newClosed} onChange={(e) => setNewClosed(e.target.checked)} className="size-4 accent-[var(--brand)]" />
          Counts as closed
        </label>
        <Button type="submit" variant="outline" disabled={pending || !newLabel.trim()}>
          <Plus /> Add status
        </Button>
      </form>
    </div>
  );
}
