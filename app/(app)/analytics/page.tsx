import type { Metadata } from "next";
import { PlannedModule } from "@/components/planned-module";

export const metadata: Metadata = { title: "Analytics" };

export default function AnalyticsPage() {
  return (
    <PlannedModule title="Analytics" milestone={5}>
      Charts of applications over time, by status, by technology and by source, built from your real records.
    </PlannedModule>
  );
}
