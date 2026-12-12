import { absoluteDate } from "@/lib/format";
import type { SubmissionRow } from "@/lib/outreach/queries";

type Field = { label?: string; type?: string; value?: string; source?: string };
type Left = { label?: string; required?: boolean; reason?: string };

const SOURCE_LABELS: Record<string, string> = { profile: "profile", resume: "résumé", cover_letter: "cover letter", you: "you", empty: "empty" };
const sourceLabel = (s: string | undefined) => {
  if (!s) return "";
  const edited = s.endsWith(" (edited by you)");
  const base = s.replace(" (edited by you)", "");
  const label = base.startsWith("answer:") ? "approved answer" : (SOURCE_LABELS[base] ?? base);
  return edited ? `${label}, edited by you` : label;
};

/** What each prefilled form held when it was submitted (or when you asked for a snapshot). */
export function SubmissionList({ applicationId, items, timeZone }: { applicationId: string; items: SubmissionRow[]; timeZone: string | null }) {
  return (
    <ul className="space-y-3">
      {items.map((s) => {
        const fields = (Array.isArray(s.fields) ? s.fields : []) as Field[];
        const left = (Array.isArray(s.left_for_you) ? s.left_for_you : []) as Left[];
        return (
          <li key={s.id} className="rounded-lg border border-border bg-card p-3">
            <p className="text-sm">
              <span className="font-medium">{absoluteDate(s.captured_at, timeZone)}</span>
              <span className="text-muted-foreground"> · {s.trigger === "submit_click" ? "on your Submit click" : "on request"} · {s.ats === "other" ? "form" : s.ats}</span>
            </p>
            <div className="mt-1 flex flex-wrap gap-3 text-xs">
              {s.screenshot_path && (
                <a href={`/applications/${applicationId}/submissions/${s.id}/screenshot`} target="_blank" rel="noopener noreferrer" className="underline underline-offset-4">
                  Screenshot
                </a>
              )}
              <a href={s.page_url} target="_blank" rel="noopener noreferrer" className="underline underline-offset-4">
                Form page
              </a>
            </div>
            <details className="mt-2 text-xs">
              <summary className="cursor-pointer text-muted-foreground">{fields.length} fields{left.length ? `, ${left.length} left for you` : ""}</summary>
              <dl className="mt-2 space-y-1.5">
                {fields.map((f, i) => (
                  <div key={i}>
                    <dt className="text-muted-foreground">
                      {f.label || "Unnamed"} <span className="opacity-70">· {sourceLabel(f.source)}</span>
                    </dt>
                    <dd className="whitespace-pre-wrap break-words">{f.value || "—"}</dd>
                  </div>
                ))}
              </dl>
            </details>
          </li>
        );
      })}
    </ul>
  );
}
