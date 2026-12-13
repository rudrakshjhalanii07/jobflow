"use client";

import { useState, useTransition } from "react";
import { toast } from "sonner";
import { saveRoundNote } from "@/app/(app)/interviews/actions";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";

/** Notes on one interview round, kept on its date: who you met, the format, what they asked, how it went. */
export function RoundNote({ reminderId, title, note }: { reminderId: string; title: string; note: string | null }) {
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState(note ?? "");
  const [pending, start] = useTransition();
  if (!open) {
    return (
      <div className="mt-1">
        {note && <p className="whitespace-pre-line text-sm text-foreground/90">{note}</p>}
        <button type="button" onClick={() => setOpen(true)} className="text-xs text-muted-foreground underline underline-offset-4 hover:text-foreground">
          {note ? "Edit notes" : "Add notes"}
        </button>
      </div>
    );
  }
  return (
    <div className="mt-2 space-y-2">
      <Textarea
        aria-label={`Notes for ${title}`}
        value={value}
        onChange={(e) => setValue(e.target.value)}
        rows={4}
        maxLength={4000}
        placeholder="Who you're meeting, the format, what they asked, how it went"
        className="bg-card text-sm"
      />
      <div className="flex gap-2">
        <Button
          size="sm"
          variant="outline"
          disabled={pending}
          onClick={() =>
            start(async () => {
              const r = await saveRoundNote({ reminderId, note: value });
              if (r.error) toast.error(r.error);
              else {
                toast.success("Notes saved");
                setOpen(false);
              }
            })
          }
        >
          {pending ? "Saving…" : "Save notes"}
        </Button>
        <Button size="sm" variant="ghost" disabled={pending} onClick={() => setOpen(false)}>
          Cancel
        </Button>
      </div>
    </div>
  );
}
