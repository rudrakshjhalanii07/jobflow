"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { z } from "zod";
import { allowedSignupEmails } from "@/lib/env";
import { createClient } from "@/lib/supabase/server";

export type AuthState = { error?: string; notice?: string; email?: string };

const credentials = z.object({
  email: z.email("Enter a valid email address").trim().toLowerCase(),
  password: z.string().min(8, "Use at least 8 characters").max(128),
});

/** Only same-site relative paths, never "//evil.com" or absolute URLs. */
function safeNext(value: FormDataEntryValue | null): string {
  const next = typeof value === "string" ? value : "";
  return next.startsWith("/") && !next.startsWith("//") && !next.startsWith("/\\") ? next : "/";
}

export async function signIn(_prev: AuthState, formData: FormData): Promise<AuthState> {
  const parsed = credentials.safeParse({ email: formData.get("email"), password: formData.get("password") });
  const email = String(formData.get("email") ?? "");
  if (!parsed.success) return { error: parsed.error.issues[0]?.message, email };

  const supabase = await createClient();
  const { error } = await supabase.auth.signInWithPassword(parsed.data);
  if (error) {
    const message =
      error.code === "invalid_credentials"
        ? "Email or password is incorrect."
        : error.code === "email_not_confirmed"
          ? "Confirm your email first: check your inbox for the link."
          : error.code === "over_request_rate_limit"
            ? "Too many attempts. Wait a minute and try again."
            : "Couldn't reach the sign-in service. Check your connection and try again.";
    if (!error.code || !["invalid_credentials", "email_not_confirmed"].includes(error.code)) {
      console.error("[auth] sign-in failed", error.code ?? error.name, error.message);
    }
    return { error: message, email };
  }
  redirect(safeNext(formData.get("next")));
}

export async function signUp(_prev: AuthState, formData: FormData): Promise<AuthState> {
  const parsed = credentials.safeParse({ email: formData.get("email"), password: formData.get("password") });
  const email = String(formData.get("email") ?? "");
  if (!parsed.success) return { error: parsed.error.issues[0]?.message, email };

  const allowed = allowedSignupEmails();
  if (!allowed.includes(parsed.data.email)) {
    return {
      error: allowed.length
        ? "This is a private workspace and that email isn't on its allowlist."
        : "Sign-up is closed. Set JOBFLOW_ALLOWED_EMAILS to open it for your address.",
      email,
    };
  }

  const h = await headers();
  const origin = h.get("origin") ?? `${h.get("x-forwarded-proto") ?? "http"}://${h.get("host")}`;
  const supabase = await createClient();
  const { data, error } = await supabase.auth.signUp({
    ...parsed.data,
    options: { emailRedirectTo: `${origin}/auth/callback?next=/onboarding` },
  });
  if (error) return { error: error.message, email };
  if (data.session) redirect("/onboarding");
  return { notice: `We sent a confirmation link to ${parsed.data.email}. Open it to finish signing up.`, email };
}
