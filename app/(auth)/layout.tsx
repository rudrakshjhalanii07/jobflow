export default function AuthLayout({ children }: LayoutProps<"/">) {
  return (
    <main className="grid min-h-dvh lg:grid-cols-[1.1fr_1fr]">
      <section className="hidden flex-col justify-between border-r border-border bg-sidebar p-12 lg:flex">
        <p className="font-heading text-xl">JobFlow</p>
        <div className="max-w-md space-y-5">
          <h1 className="text-4xl leading-tight">Find the right roles. Keep every lead in one place.</h1>
          <p className="text-muted-foreground">
            Jobs are collected and sorted against your stack automatically. Applications and messages stay yours to
            send.
          </p>
        </div>
        <p className="text-sm text-muted-foreground">Private workspace</p>
      </section>
      <section className="flex items-center justify-center px-6 py-16">
        <div className="w-full max-w-sm">{children}</div>
      </section>
    </main>
  );
}
