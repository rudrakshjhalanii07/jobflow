import type { Metadata } from "next";
import { Suspense } from "react";
import { ListSkeleton } from "@/components/loading";
import { LibraryAdd } from "@/components/materials/library-add";
import { MaterialEditor } from "@/components/materials/material-editor";
import { PageBody, PageHeader } from "@/components/page";
import { requireOnboardedUser } from "@/lib/auth";
import { parseGrounding } from "@/lib/materials/grounding";
import { listLibrary } from "@/lib/materials/queries";
import { ANSWER_TEMPLATES } from "@/lib/materials/templates";

export const metadata: Metadata = { title: "Answer library" };

async function Library() {
  const { supabase, user } = await requireOnboardedUser();
  const library = await listLibrary(supabase, user.id);
  return (
    <div className="max-w-3xl space-y-6">
      <LibraryAdd templates={ANSWER_TEMPLATES.map((t) => ({ key: t.key, question: t.question }))} />
      {library.length === 0 ? (
        <p className="text-sm text-muted-foreground">No saved answers yet. Save one from an application, or add the questions you&rsquo;re asked most.</p>
      ) : (
        <ul className="space-y-4">
          {library.map((m) => (
            <li key={`${m.id}:${m.status}:${m.body.length}`}>
              <MaterialEditor
                label="Answer"
                material={{ id: m.id, kind: "answer", question: m.question, body: m.body, status: m.status, origin: m.origin, applicationId: null, grounding: parseGrounding(m.grounding) }}
              />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export default function AnswersPage() {
  return (
    <>
      <PageHeader
        title="Answer library"
        description="Answers you reuse across applications. When an application asks something similar, JobFlow offers your saved answer; the copy is checked again against that job."
      />
      <PageBody>
        <Suspense fallback={<ListSkeleton />}>
          <Library />
        </Suspense>
      </PageBody>
    </>
  );
}
