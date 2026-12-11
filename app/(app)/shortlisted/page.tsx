import type { Metadata } from "next";
import { Suspense } from "react";
import { JobResults } from "@/components/jobs/job-results";
import { ListSkeleton } from "@/components/loading";
import { PageBody, PageHeader } from "@/components/page";

export const metadata: Metadata = { title: "Shortlisted" };

export default function ShortlistedPage({ searchParams }: PageProps<"/shortlisted">) {
  return (
    <>
      <PageHeader title="Shortlisted" description="Jobs you starred. Start an application when you decide to go for one." />
      <PageBody>
        <Suspense fallback={<ListSkeleton />}>
          <JobResults searchParams={searchParams} basePath="/shortlisted" force={{ status: "shortlisted" }} startable />
        </Suspense>
      </PageBody>
    </>
  );
}
