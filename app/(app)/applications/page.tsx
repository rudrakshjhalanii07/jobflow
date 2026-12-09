import type { Metadata } from "next";
import { Suspense } from "react";
import { ApplicationResults } from "@/components/applications/application-results";
import { ListSkeleton } from "@/components/loading";
import { PageBody, PageHeader } from "@/components/page";

export const metadata: Metadata = { title: "Applications" };

export default function ApplicationsPage({ searchParams }: PageProps<"/applications">) {
  return (
    <>
      <PageHeader
        title="Applications"
        description="Jobs you chose to pursue. Drag cards between stages, or switch to the table."
      />
      <PageBody>
        <Suspense fallback={<ListSkeleton />}>
          <ApplicationResults searchParams={searchParams} />
        </Suspense>
      </PageBody>
    </>
  );
}
