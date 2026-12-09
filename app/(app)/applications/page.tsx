import type { Metadata } from "next";
import { PlannedModule } from "@/components/planned-module";

export const metadata: Metadata = { title: "Applications" };

export default function ApplicationsPage() {
  return (
    <PlannedModule title="Applications" milestone={2}>
      A Kanban board and table for every application you create, with status history, dates, résumé version and notes. Applications are only created when you choose to.
    </PlannedModule>
  );
}
