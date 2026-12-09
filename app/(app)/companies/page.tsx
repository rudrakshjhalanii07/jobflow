import type { Metadata } from "next";
import { PlannedModule } from "@/components/planned-module";

export const metadata: Metadata = { title: "Companies" };

export default function CompaniesPage() {
  return (
    <PlannedModule title="Companies" milestone={4}>
      A directory of every company you have seen jobs from, with size, funding stage and notes. Companies are already being recorded as jobs come in.
    </PlannedModule>
  );
}
