import type { Metadata } from "next";
import { PlannedModule } from "@/components/planned-module";

export const metadata: Metadata = { title: "Follow-ups" };

export default function FollowupsPage() {
  return (
    <PlannedModule title="Follow-ups" milestone={4}>
      Reminders to follow up after applying, after unanswered emails, and before interviews, on intervals you set.
    </PlannedModule>
  );
}
