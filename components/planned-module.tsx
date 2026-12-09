import { EmptyState, PageBody, PageHeader } from "@/components/page";

/** Placeholder for modules on the roadmap. States plainly that nothing is here yet. */
export function PlannedModule({
  title,
  milestone,
  children,
}: {
  title: string;
  milestone: number;
  children: React.ReactNode;
}) {
  return (
    <>
      <PageHeader title={title} />
      <PageBody>
        <EmptyState title={`Arrives in milestone ${milestone}`}>{children}</EmptyState>
      </PageBody>
    </>
  );
}
