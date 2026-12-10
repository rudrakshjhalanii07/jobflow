import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { Plus } from "lucide-react";
import { JobResults } from "@/components/jobs/job-results";
import { ListSkeleton } from "@/components/loading";
import { PageBody, PageHeader } from "@/components/page";
import { Button } from "@/components/ui/button";

export const metadata: Metadata = { title: "Discover jobs" };

export default function JobsPage({ searchParams }: PageProps<"/jobs">) {
  return (
    <>
      <PageHeader
        title="Discover jobs"
        description="Relevant jobs you can take, and every job you add yourself. Review and Everything hold the rest."
        actions={
          <Button render={<Link href="/jobs/new" />}>
            <Plus /> Add a job
          </Button>
        }
      />
      <PageBody>
        <Suspense fallback={<ListSkeleton />}>
          <JobResults searchParams={searchParams} basePath="/jobs" discover />
        </Suspense>
      </PageBody>
    </>
  );
}
