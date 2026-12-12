import { AGENCY_EVIDENCE_LABELS, type AgencySignal } from "@/lib/applications/agency";
import type { DuplicateRow } from "@/lib/applications/duplicate-check";
import type { DuplicateItem } from "./duplicate-list";

/** One line for lists: what the posting says about an agency, or nothing. */
export function agencyNote(signal: AgencySignal): string | null {
  if (signal.involvement !== "agency") return null;
  if (signal.client === "disclosed" && signal.clientName) return `Agency posting for ${signal.clientName}`;
  if (signal.client === "undisclosed") return "Agency posting, client not disclosed";
  return "Agency posting, client not named";
}

/**
 * What the posting says about who is hiring. Read from the posting text,
 * never from the company's name, and never used to rank or hide a job.
 */
export function AgencyReading({ signal, postingCompany }: { signal: AgencySignal; postingCompany: string }) {
  if (signal.involvement === "no_text")
    return (
      <p className="text-sm text-muted-foreground">
        There&rsquo;s no posting text to read, so JobFlow can&rsquo;t tell whether {postingCompany} is the employer or a recruiter. Check the posting.
      </p>
    );
  if (signal.involvement === "none_found")
    return <p className="text-sm text-muted-foreground">The posting doesn&rsquo;t mention a recruiter or agency: it reads as {postingCompany}&rsquo;s own.</p>;

  const client =
    signal.client === "disclosed" && signal.clientName
      ? `It names the client as ${signal.clientName}. Check that against the posting before relying on it.`
      : signal.client === "undisclosed"
        ? "It keeps the client confidential, so no employer is recorded until you know it."
        : "It doesn't name the client.";
  return (
    <div className="space-y-3 text-sm">
      <p>
        {postingCompany} looks like a recruiter hiring for a client. <span className="text-muted-foreground">{client}</span>
      </p>
      <ul className="space-y-2" aria-label="What the posting says">
        {signal.evidence.map((e) => (
          <li key={e.kind + e.quote} className="border-l-2 border-border pl-3">
            <span className="block text-xs text-muted-foreground">{AGENCY_EVIDENCE_LABELS[e.kind]}</span>
            <q className="text-[0.9rem]">{e.quote}</q>
          </li>
        ))}
      </ul>
      <p className="text-xs text-muted-foreground">Agency jobs are ranked and shown like any other: this only keeps employer and agency apart.</p>
    </div>
  );
}

/** Duplicate rows as list items, with where each was found and its agency reading. */
export function duplicateItems(rows: DuplicateRow[], sourceLabel: (s: string) => string): DuplicateItem[] {
  return rows.map((r) => ({
    jobId: r.jobId,
    title: r.title,
    companyName: r.companyName,
    level: r.level,
    reasons: r.reasons,
    applicationId: r.application?.id ?? null,
    status: r.application?.status ?? null,
    note: [`Found via ${sourceLabel(r.source)}`, agencyNote(r.agency), r.closedAt ? "closed" : null].filter(Boolean).join(" · "),
  }));
}
