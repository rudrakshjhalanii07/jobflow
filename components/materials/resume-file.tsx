"use client";

import { useActionState, useTransition } from "react";
import { Download, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { createBaseResume, deleteResume, removeResumeFile, uploadResumeFile } from "@/app/(app)/resumes/actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

function size(bytes: number) {
  return bytes < 1024 * 1024 ? `${Math.round(bytes / 1024)} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/** The PDF you actually send: kept in a private folder, opened through a short-lived link. */
export function ResumeFile({ resumeId, file }: { resumeId: string; file: { name: string; size: number } | null }) {
  const [pending, start] = useTransition();
  const [state, action, uploading] = useActionState(async (prev: Awaited<ReturnType<typeof uploadResumeFile>>, formData: FormData) => {
    const r = await uploadResumeFile(prev, formData);
    if (r.ok) toast.success("PDF uploaded");
    else if (r.error) toast.error(r.error);
    return r;
  }, {});

  return (
    <div className="space-y-3">
      {file ? (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <a href={`/resumes/${resumeId}/file`} className="inline-flex items-center gap-1.5 font-medium underline-offset-2 hover:underline">
            <Download className="size-4" /> {file.name}
          </a>
          <span className="text-xs text-muted-foreground">{size(file.size)}</span>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="text-muted-foreground hover:text-destructive"
            disabled={pending}
            onClick={() =>
              start(async () => {
                const r = await removeResumeFile(resumeId);
                if (r.error) toast.error(r.error);
                else toast.success("PDF removed");
              })
            }
          >
            <Trash2 className="size-3.5" /> Remove
          </Button>
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">No PDF attached.</p>
      )}
      <form action={action} className="space-y-1.5">
        <input type="hidden" name="resumeId" value={resumeId} />
        <Label htmlFor="file">{file ? "Replace the PDF" : "Attach the PDF you send"}</Label>
        <div className="flex flex-wrap gap-2">
          <Input id="file" name="file" type="file" accept="application/pdf" className="max-w-xs bg-card" aria-invalid={Boolean(state.fieldErrors?.file)} />
          <Button type="submit" variant="outline" disabled={uploading}>
            {uploading ? "Uploading…" : "Upload"}
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">PDF, up to 4 MB. Only you can open it. Replacing an approved résumé&rsquo;s PDF makes it a draft again.</p>
        {state.fieldErrors?.file && <p className="text-xs text-destructive">{state.fieldErrors.file}</p>}
      </form>
    </div>
  );
}

export function NewResumeForm() {
  const [state, action, pending] = useActionState(createBaseResume, {});
  return (
    <form action={action} className="flex flex-wrap items-end gap-2" aria-label="New base résumé">
      <div className="space-y-1.5">
        <Label htmlFor="new-resume-name">New base résumé</Label>
        <Input id="new-resume-name" name="name" required maxLength={120} placeholder="e.g. Backend" className="w-64 bg-card" aria-invalid={Boolean(state.fieldErrors?.name)} />
      </div>
      <Button type="submit" disabled={pending}>
        {pending ? "Creating…" : "Create from your library"}
      </Button>
      {state.error && <p className="w-full text-xs text-destructive">{state.error}</p>}
    </form>
  );
}

export function DeleteResume({ resumeId, name }: { resumeId: string; name: string }) {
  const [pending, start] = useTransition();
  return (
    <Button
      type="button"
      variant="ghost"
      className="text-muted-foreground hover:text-destructive"
      disabled={pending}
      onClick={() => {
        if (!confirm(`Delete “${name}” and its PDF? Applications using it will show no résumé.`)) return;
        start(async () => {
          const r = await deleteResume(resumeId);
          if (r?.error) toast.error(r.error);
        });
      }}
    >
      <Trash2 className="size-4" /> Delete résumé
    </Button>
  );
}
