"use client";

import Link from "next/link";
import { useState, useTransition, type DragEvent } from "react";
import { CalendarClock, GripVertical } from "lucide-react";
import { toast } from "sonner";
import { moveApplication } from "@/app/(app)/applications/actions";
import { cn } from "@/lib/utils";
import { StatusSelect, type StatusOption } from "./status-select";

export type BoardCard = {
  id: string;
  statusId: string;
  title: string;
  company: string;
  applied: string | null;
  nextInterview: string | null;
  nextFollowUp: string | null;
  followUpOverdue: boolean;
};

/**
 * Kanban view of one page of applications (same filters, order and page as
 * the table). Drag a card to another column, or use its "Move to" menu, which
 * also works by keyboard and on touch screens.
 */
export function ApplicationBoard({ cards, columns, statuses }: { cards: BoardCard[]; columns: StatusOption[]; statuses: StatusOption[] }) {
  const [moved, setMoved] = useState<Record<string, string>>({});
  const [dragging, setDragging] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const [, start] = useTransition();

  const statusOf = (c: BoardCard) => moved[c.id] ?? c.statusId;

  const move = (card: BoardCard, statusId: string) => {
    const from = statusOf(card);
    if (from === statusId) return;
    setMoved((m) => ({ ...m, [card.id]: statusId }));
    const to = statuses.find((s) => s.id === statusId)?.label ?? "the new status";
    start(async () => {
      const r = await moveApplication(card.id, statusId);
      if (r.error) {
        setMoved((m) => ({ ...m, [card.id]: from }));
        toast.error(r.error);
      } else toast.success(`Moved to ${to}`);
    });
  };

  const onDrop = (e: DragEvent, statusId: string) => {
    e.preventDefault();
    setOver(null);
    const card = cards.find((c) => c.id === e.dataTransfer.getData("text/application-id"));
    if (card) move(card, statusId);
  };

  return (
    <div className="-mx-5 overflow-x-auto px-5 pb-2 lg:-mx-10 lg:px-10">
      <div className="flex min-w-max gap-3" role="list" aria-label="Pipeline">
        {columns.map((col) => {
          const list = cards.filter((c) => statusOf(c) === col.id);
          return (
            <section
              key={col.id}
              role="listitem"
              aria-label={`${col.label}, ${list.length} application${list.length === 1 ? "" : "s"}`}
              data-status-column={col.label}
              onDragOver={(e) => {
                if (!dragging) return;
                e.preventDefault();
                e.dataTransfer.dropEffect = "move";
                setOver(col.id);
              }}
              onDragLeave={() => setOver((o) => (o === col.id ? null : o))}
              onDrop={(e) => onDrop(e, col.id)}
              className={cn(
                "flex w-68 shrink-0 flex-col rounded-lg border border-border bg-muted/40 transition-colors",
                col.is_closed && "bg-muted/20",
                over === col.id && "border-brand bg-brand-wash/50",
              )}
            >
              <header className="flex items-baseline justify-between gap-2 px-3 pt-3 pb-2">
                <h3 className={cn("text-sm font-medium", col.is_closed && "text-muted-foreground")}>{col.label}</h3>
                <span className="text-xs text-muted-foreground tabular">{list.length}</span>
              </header>
              <ol className="flex min-h-24 flex-col gap-2 px-2 pb-2">
                {list.map((card) => (
                  <li
                    key={card.id}
                    draggable
                    onDragStart={(e) => {
                      e.dataTransfer.setData("text/application-id", card.id);
                      e.dataTransfer.effectAllowed = "move";
                      setDragging(card.id);
                    }}
                    onDragEnd={() => {
                      setDragging(null);
                      setOver(null);
                    }}
                    className={cn(
                      "group rounded-md border border-border bg-card p-3 text-sm shadow-xs",
                      dragging === card.id && "opacity-50",
                    )}
                  >
                    <div className="flex items-start gap-1.5">
                      <GripVertical className="mt-0.5 size-4 shrink-0 cursor-grab text-muted-foreground/60" aria-hidden />
                      <div className="min-w-0 flex-1">
                        <Link href={`/applications/${card.id}`} className="font-medium leading-snug hover:underline hover:underline-offset-4">
                          {card.title}
                        </Link>
                        <p className="truncate text-muted-foreground">{card.company}</p>
                      </div>
                    </div>
                    {(card.nextInterview || card.nextFollowUp || card.applied) && (
                      <ul className="mt-2 space-y-0.5 text-xs text-muted-foreground">
                        {card.nextInterview && (
                          <li className="flex items-center gap-1">
                            <CalendarClock className="size-3" /> Interview {card.nextInterview}
                          </li>
                        )}
                        {card.nextFollowUp && (
                          <li className={cn(card.followUpOverdue && "font-medium text-amber-ink")}>
                            Follow up {card.nextFollowUp}
                            {card.followUpOverdue && " (due)"}
                          </li>
                        )}
                        {card.applied && <li>Applied {card.applied}</li>}
                      </ul>
                    )}
                    <StatusSelect
                      applicationId={card.id}
                      statusId={statusOf(card)}
                      statuses={statuses}
                      label={`Move ${card.title} at ${card.company}`}
                      className="mt-3 h-7 w-full text-xs"
                      onMoved={(statusId) => setMoved((m) => ({ ...m, [card.id]: statusId }))}
                    />
                  </li>
                ))}
                {list.length === 0 && (
                  <li className="rounded-md border border-dashed border-border px-3 py-6 text-center text-xs text-muted-foreground">
                    {dragging ? "Drop here" : "Nothing here"}
                  </li>
                )}
              </ol>
            </section>
          );
        })}
      </div>
    </div>
  );
}
