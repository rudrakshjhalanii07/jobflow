import type { Metadata } from "next";
import { Suspense } from "react";
import { ListSkeleton } from "@/components/loading";
import { ExperienceCard, ExperienceForm } from "@/components/materials/experience-form";
import { PageBody, PageHeader } from "@/components/page";
import { requireOnboardedUser } from "@/lib/auth";
import { EXPERIENCE_KIND_PLURALS, EXPERIENCE_KINDS, sortEntries } from "@/lib/materials/experience";
import { listEntries } from "@/lib/materials/queries";

export const metadata: Metadata = { title: "Experience" };

async function Library() {
  const { supabase, user } = await requireOnboardedUser();
  const entries = await listEntries(supabase, user.id);
  const groups = EXPERIENCE_KINDS.map((kind) => ({ kind, items: sortEntries(entries.filter((e) => e.kind === kind)) })).filter((g) => g.items.length);

  return (
    <div className="grid gap-12 lg:grid-cols-[minmax(0,1fr)_minmax(0,30rem)]">
      <div className="min-w-0 space-y-10">
        {groups.length === 0 ? (
          <div className="rounded-lg border border-dashed border-border px-6 py-12 text-sm text-muted-foreground">
            <p className="font-heading text-xl text-foreground">Nothing here yet</p>
            <p className="mt-2 max-w-md">
              Start with your current job: what you did, what changed because of it, and the stack. Résumés and drafts can only use what you put here.
            </p>
          </div>
        ) : (
          groups.map((g) => (
            <section key={g.kind} aria-labelledby={`group-${g.kind}`} className="space-y-3">
              <h2 id={`group-${g.kind}`} className="text-xl">
                {EXPERIENCE_KIND_PLURALS[g.kind]}
              </h2>
              <ul className="space-y-3">
                {g.items.map((e) => (
                  <ExperienceCard key={`${e.id}:${e.title}:${e.highlights.length}`} entry={e} />
                ))}
              </ul>
            </section>
          ))
        )}
      </div>
      <section aria-labelledby="add-entry" className="space-y-4 lg:sticky lg:top-6 lg:self-start">
        <h2 id="add-entry" className="text-xl">
          Add an entry
        </h2>
        <ExperienceForm />
      </section>
    </div>
  );
}

export default function ExperiencePage() {
  return (
    <>
      <PageHeader
        title="Experience"
        description="The only source of facts about you. Résumés quote it word for word, drafts are built from it, and every draft is checked against it before you approve it."
      />
      <PageBody>
        <Suspense fallback={<ListSkeleton />}>
          <Library />
        </Suspense>
      </PageBody>
    </>
  );
}
