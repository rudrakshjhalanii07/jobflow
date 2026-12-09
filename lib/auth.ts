import "server-only";
import { cache } from "react";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import type { Tables } from "@/lib/supabase/database.types";

export type SessionUser = { id: string; email: string | null };

/**
 * Data Access Layer entry point. Verifies the session (JWT signature via
 * getClaims) once per request. Every page and Server Action goes through
 * here rather than trusting the proxy.
 */
export const getSession = cache(async () => {
  const supabase = await createClient();
  const { data, error } = await supabase.auth.getClaims();
  const sub = data?.claims?.sub;
  if (error || !sub) return { supabase, user: null };
  const email = typeof data.claims.email === "string" ? data.claims.email : null;
  return { supabase, user: { id: sub, email } satisfies SessionUser };
});

export async function requireUser() {
  const { supabase, user } = await getSession();
  if (!user) redirect("/login");
  return { supabase, user };
}

export const getProfile = cache(async (userId: string): Promise<Tables<"profiles"> | null> => {
  const { supabase } = await getSession();
  const { data } = await supabase.from("profiles").select("*").eq("id", userId).maybeSingle();
  return data;
});

/** For app pages: signed in and finished onboarding, or redirected. */
export async function requireOnboardedUser() {
  const { supabase, user } = await requireUser();
  const profile = await getProfile(user.id);
  if (!profile?.onboarded_at) redirect("/onboarding");
  return { supabase, user, profile };
}
