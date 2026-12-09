import type { Metadata } from "next";
import { PlannedModule } from "@/components/planned-module";

export const metadata: Metadata = { title: "Contacts" };

export default function ContactsPage() {
  return (
    <PlannedModule title="Contacts" milestone={4}>
      Founders, engineering managers and recruiters linked to companies, with source and verification status. Guessed emails are never marked verified.
    </PlannedModule>
  );
}
