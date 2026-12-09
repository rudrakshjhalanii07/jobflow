import type { Metadata } from "next";
import { Suspense } from "react";
import { AuthForm } from "../auth-form";

export const metadata: Metadata = { title: "Sign in" };

export default function LoginPage() {
  return (
    <>
      <p className="mb-10 font-heading text-xl lg:hidden">JobFlow</p>
      <h2 className="mb-1 text-2xl">Sign in</h2>
      <p className="mb-8 text-sm text-muted-foreground">Welcome back to your job search.</p>
      <Suspense>
        <AuthForm mode="login" />
      </Suspense>
    </>
  );
}
