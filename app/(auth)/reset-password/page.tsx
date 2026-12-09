import type { Metadata } from "next";
import { ResetPasswordForm } from "../password-forms";

export const metadata: Metadata = { title: "Choose a new password" };

// Reached from the reset email via /auth/callback, which signs the visitor
// in first. Signed-out visitors are sent to /login by the proxy.
export default function ResetPasswordPage() {
  return (
    <>
      <p className="mb-10 font-heading text-xl lg:hidden">JobFlow</p>
      <h2 className="mb-1 text-2xl">Choose a new password</h2>
      <p className="mb-8 text-sm text-muted-foreground">You&rsquo;ll stay signed in on this device.</p>
      <ResetPasswordForm />
    </>
  );
}
