import type { Metadata } from "next";
import { PlannedModule } from "@/components/planned-module";

export const metadata: Metadata = { title: "Outreach" };

export default function OutreachPage() {
  return (
    <PlannedModule title="Outreach" milestone={4}>
      Reusable templates for recruiter and founder emails and LinkedIn messages, saved as drafts in Gmail only after you approve them. Nothing is sent automatically.
    </PlannedModule>
  );
}
