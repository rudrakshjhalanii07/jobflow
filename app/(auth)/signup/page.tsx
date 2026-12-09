import type { Metadata } from "next";
import { Suspense } from "react";
import { AuthForm } from "../auth-form";

export const metadata: Metadata = { title: "Create account" };

export default function SignupPage() {
  return (
    <>
      <p className="mb-10 font-heading text-xl lg:hidden">JobFlow</p>
      <h2 className="mb-1 text-2xl">Create your account</h2>
      <p className="mb-8 text-sm text-muted-foreground">JobFlow is single-user. Only allowlisted emails can sign up.</p>
      <Suspense>
        <AuthForm mode="signup" />
      </Suspense>
    </>
  );
}
