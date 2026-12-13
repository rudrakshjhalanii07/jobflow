import Link from "next/link";
import { techLabel } from "@/lib/matching/dictionary";
import type { PrepFacts } from "@/lib/interviews/schema";
import { cn } from "@/lib/utils";

const YOURS: Record<string, string> = { core: "core", secondary: "secondary", learning: "learning" };

/** The facts beside your prep notes, all read from the posting and your own library. Nothing here is generated. */
export function PrepFactsPanel({
  facts,
  labels,
  contacts,
  answers,
}: {
  facts: PrepFacts;
  labels: Map<string, string>;
  contacts: { id: string; name: string; designation: string | null }[];
  answers: { id: string; question: string | null; body: string }[];
}) {
  const label = (slug: string) => techLabel(slug, labels.get(slug));
  return (
    <div className="space-y-6 rounded-md border border-border bg-card/50 p-4 text-sm">
      <div className="space-y-2">
        <h3 className="text-sm font-medium">The posting&rsquo;s stack</h3>
        {facts.stack.length === 0 ? (
          <p className="text-muted-foreground">No technologies were found in the posting.</p>
        ) : (
          <ul className="flex flex-wrap gap-1.5" aria-label="Technologies in the posting">
            {facts.stack.map((t) => (
              <li
                key={t.slug}
                className={cn("rounded px-1.5 py-0.5 text-xs", t.yours ? "bg-brand-wash text-brand-ink" : "bg-muted text-muted-foreground")}
                title={t.yours ? `In your stack (${YOURS[t.yours]})` : "Not in your stack"}
              >
                {label(t.slug)}
                <span className="sr-only">{t.yours ? `, in your stack (${YOURS[t.yours]})` : ", not in your stack"}</span>
              </li>
            ))}
          </ul>
        )}
        {facts.gaps.length > 0 && (
          <p className="text-muted-foreground">
            Required, and in none of your library entries: <span className="text-foreground">{facts.gaps.map(label).join(", ")}</span>. Expect questions on these.
          </p>
        )}
      </div>

      <div className="space-y-2">
        <h3 className="text-sm font-medium">Stories from your library</h3>
        {facts.stories.length === 0 ? (
          <p className="text-muted-foreground">
            None of your{" "}
            <Link href="/experience" className="underline underline-offset-4">
              experience entries
            </Link>{" "}
            mention this stack yet.
          </p>
        ) : (
          <ul className="space-y-3">
            {facts.stories.map((s) => (
              <li key={s.entryId}>
                <p>
                  <span className="font-medium">{s.title}</span>
                  {s.organization && <span className="text-muted-foreground"> · {s.organization}</span>}
                  <span className="text-muted-foreground"> · {s.matched.map(label).join(", ")}</span>
                </p>
                {s.highlights.length > 0 && (
                  <ul className="mt-1 list-disc space-y-0.5 pl-5 text-muted-foreground">
                    {s.highlights.map((h, i) => (
                      <li key={i}>{h}</li>
                    ))}
                  </ul>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>

      {answers.length > 0 && (
        <details className="space-y-2">
          <summary className="cursor-pointer text-sm font-medium">Answers you&rsquo;ve approved ({answers.length})</summary>
          <ul className="mt-2 space-y-3">
            {answers.map((a) => (
              <li key={a.id}>
                <p className="font-medium">{a.question}</p>
                <p className="whitespace-pre-line text-muted-foreground">{a.body}</p>
              </li>
            ))}
          </ul>
        </details>
      )}

      {contacts.length > 0 && (
        <div className="space-y-2">
          <h3 className="text-sm font-medium">People you know there</h3>
          <ul className="space-y-1">
            {contacts.map((c) => (
              <li key={c.id}>
                <Link href={`/contacts/${c.id}`} className="underline underline-offset-4">
                  {c.name}
                </Link>
                {c.designation && <span className="text-muted-foreground"> · {c.designation}</span>}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
