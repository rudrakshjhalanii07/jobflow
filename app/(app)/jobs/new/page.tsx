import type { Metadata } from "next";
import { PageBody, PageHeader } from "@/components/page";
import { ManualJobForm } from "./manual-job-form";

export const metadata: Metadata = { title: "Add a job" };

export default function NewJobPage() {
  return (
    <>
      <PageHeader
        title="Add a job"
        description="For postings you found yourself. It goes through the same duplicate check and matching as collected jobs."
      />
      <PageBody>
        <ManualJobForm />
      </PageBody>
    </>
  );
}
