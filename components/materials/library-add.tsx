"use client";

import { useState, useTransition } from "react";
import { Plus } from "lucide-react";
import { toast } from "sonner";
import { addAnswer } from "@/app/(app)/answers/actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

/** Adds a question to the library: blank, or drafted from a common-question template. */
export function LibraryAdd({ templates }: { templates: { key: string; question: string }[] }) {
  const [pending, start] = useTransition();
  const [question, setQuestion] = useState("");
  const add = (input: { question?: string; templateKey?: string }) =>
    start(async () => {
      const r = await addAnswer({ applicationId: null, ...input });
      if (r.error) toast.error(r.error);
      else {
        setQuestion("");
        toast.success("Added to your library");
        for (const n of r.notes ?? []) toast.info(n, { duration: 9000 });
      }
    });
  return (
    <div className="space-y-3 rounded-lg border border-dashed border-border p-4">
      <div className="space-y-1.5">
        <Label htmlFor="library-question">Add a question you get asked</Label>
        <div className="flex flex-wrap gap-2">
          <Input id="library-question" value={question} onChange={(e) => setQuestion(e.target.value)} maxLength={1000} placeholder="e.g. What is your notice period?" className="min-w-64 flex-1 bg-card" />
          <Button type="button" disabled={pending || !question.trim()} onClick={() => add({ question })}>
            <Plus className="size-4" /> Add
          </Button>
        </div>
      </div>
      <div className="flex flex-col gap-1 text-xs text-muted-foreground">
        <label htmlFor="library-answer-template">Or start from a common question</label>
        <select id="library-answer-template" className="h-9 max-w-md rounded-md border border-input bg-card px-2 text-sm" value="" disabled={pending} onChange={(e) => e.target.value && add({ templateKey: e.target.value })}>
          <option value="">Choose a question…</option>
          {templates.map((t) => (
            <option key={t.key} value={t.key}>
              {t.question}
            </option>
          ))}
        </select>
      </div>
    </div>
  );
}
