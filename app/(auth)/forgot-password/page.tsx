import type { Metadata } from "next";
import { ForgotPasswordForm } from "../password-forms";

export const metadata: Metadata = { title: "Reset password" };

export default function ForgotPasswordPage() {
  return (
    <>
      <p className="mb-10 font-heading text-xl lg:hidden">JobFlow</p>
      <h2 className="mb-1 text-2xl">Reset your password</h2>
      <p className="mb-8 text-sm text-muted-foreground">We&rsquo;ll email you a link to choose a new one.</p>
      <ForgotPasswordForm />
    </>
  );
}
