import Link from "next/link";
import { Suspense } from "react";
import { LogOut } from "lucide-react";
import { MobileNav } from "@/components/shell/mobile-nav";
import { NavLinks } from "@/components/shell/nav-links";
import { getSession } from "@/lib/auth";

async function UserBlock() {
  const { user } = await getSession();
  if (!user) return null;
  return (
    <form action="/auth/signout" method="post" className="flex items-center gap-2 px-3">
      <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground" title={user.email ?? undefined}>
        {user.email}
      </span>
      <button
        type="submit"
        className="rounded p-1 text-muted-foreground hover:bg-sidebar-accent hover:text-foreground"
        aria-label="Sign out"
        title="Sign out"
      >
        <LogOut className="size-4" />
      </button>
    </form>
  );
}

export default function AppLayout({ children }: LayoutProps<"/">) {
  return (
    <div className="min-h-dvh lg:grid lg:grid-cols-[15rem_1fr]">
      <aside className="sticky top-0 hidden h-dvh flex-col border-r border-sidebar-border bg-sidebar py-5 lg:flex">
        <Link href="/" className="mb-6 px-6 font-heading text-xl">
          JobFlow
        </Link>
        <div className="flex-1 overflow-y-auto px-3">
          <NavLinks />
        </div>
        <Suspense fallback={<div className="h-6" />}>
          <UserBlock />
        </Suspense>
      </aside>

      <header className="sticky top-0 z-30 flex h-14 items-center gap-2 border-b border-border bg-background/95 px-3 backdrop-blur lg:hidden">
        <MobileNav />
        <Link href="/" className="font-heading text-lg">
          JobFlow
        </Link>
      </header>

      <main className="min-w-0">{children}</main>
    </div>
  );
}
