import type { Metadata } from "next";
import { Suspense } from "react";
import { JobResults } from "@/components/jobs/job-results";
import { ListSkeleton } from "@/components/loading";
import { PageBody, PageHeader } from "@/components/page";

export const metadata: Metadata = { title: "Shortlisted" };

export default function ShortlistedPage({ searchParams }: PageProps<"/shortlisted">) {
  return (
    <>
      <PageHeader title="Shortlisted" description="Jobs you starred. Decide which ones become applications." />
      <PageBody>
        <Suspense fallback={<ListSkeleton />}>
          <JobResults searchParams={searchParams} basePath="/shortlisted" force={{ status: "shortlisted" }} />
        </Suspense>
      </PageBody>
    </>
  );
}
