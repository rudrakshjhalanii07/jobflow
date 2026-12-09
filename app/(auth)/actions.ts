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

async function requestOrigin() {
  const h = await headers();
  return h.get("origin") ?? `${h.get("x-forwarded-proto") ?? "http"}://${h.get("host")}`;
}

/**
 * Email a password-reset link. The link comes back through /auth/callback
 * (PKCE), which needs the code verifier this sets as a cookie, so it must be
 * opened in the same browser. The answer is the same whether or not the
 * address has an account, so it can't be used to discover who signed up.
 */
export async function requestPasswordReset(_prev: AuthState, formData: FormData): Promise<AuthState> {
  const parsed = credentials.shape.email.safeParse(formData.get("email"));
  const email = String(formData.get("email") ?? "");
  if (!parsed.success) return { error: parsed.error.issues[0]?.message, email };

  const supabase = await createClient();
  const { error } = await supabase.auth.resetPasswordForEmail(parsed.data, {
    redirectTo: `${await requestOrigin()}/auth/callback?next=/reset-password`,
  });
  if (error) {
    if (error.code === "over_email_send_rate_limit" || error.code === "over_request_rate_limit") {
      return { error: "Too many reset emails. Wait a few minutes and try again.", email };
    }
    console.error("[auth] reset request failed", error.code ?? error.name, error.message);
    return { error: "Couldn't send the email. Try again in a moment.", email };
  }
  return {
    notice: `If ${parsed.data} has an account, a reset link is on its way. Open it in this browser.`,
    email,
  };
}

const newPassword = z
  .object({
    password: credentials.shape.password,
    confirm: z.string(),
  })
  .refine((v) => v.password === v.confirm, { message: "The two passwords don't match.", path: ["confirm"] });

/** Set a new password for the session the reset link opened. */
export async function updatePassword(_prev: AuthState, formData: FormData): Promise<AuthState> {
  const parsed = newPassword.safeParse({ password: formData.get("password"), confirm: formData.get("confirm") });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message };

  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  if (!data?.claims?.sub) return { error: "Your reset link has expired. Request a new one." };

  const { error } = await supabase.auth.updateUser({ password: parsed.data.password });
  if (error) {
    if (error.code === "same_password") return { error: "That's your current password. Choose a new one." };
    if (error.code === "weak_password") return { error: "That password is too weak. Use a longer one." };
    console.error("[auth] password update failed", error.code ?? error.name, error.message);
    return { error: "Couldn't update your password. Try again." };
  }
  redirect("/");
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

  const supabase = await createClient();
  const { data, error } = await supabase.auth.signUp({
    ...parsed.data,
    options: { emailRedirectTo: `${await requestOrigin()}/auth/callback?next=/onboarding` },
  });
  if (error) return { error: error.message, email };
  if (data.session) redirect("/onboarding");
  return { notice: `We sent a confirmation link to ${parsed.data.email}. Open it to finish signing up.`, email };
}
