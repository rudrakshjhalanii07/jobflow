import "server-only";
import { createServerClient } from "@supabase/ssr";
import { connection } from "next/server";
import { cookies } from "next/headers";
import { publicEnv } from "@/lib/env";
import type { Database } from "./database.types";

export type ServerSupabase = Awaited<ReturnType<typeof createClient>>;

/**
 * A Supabase client acting as the signed-in user. Every query goes through
 * Row Level Security. Reads cookies, so callers must sit inside a Suspense
 * boundary (Cache Components) or in a Server Action / Route Handler.
 *
 * `connection()` first: the auth client compares token expiry with the
 * current time, which Next forbids while prerendering the App Shell (Partial
 * Prefetching resolves cookie-backed content there). Session-dependent UI is
 * per-request anyway, so it renders at request time.
 */
export async function createClient() {
  await connection();
  const env = publicEnv();
  const cookieStore = await cookies();
  return createServerClient<Database>(env.NEXT_PUBLIC_SUPABASE_URL, env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY, {
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll(cookiesToSet) {
        try {
          for (const { name, value, options } of cookiesToSet) cookieStore.set(name, value, options);
        } catch {
          // Called from a Server Component, where cookies are read-only.
          // The proxy refreshes the session, so this is safe to ignore.
        }
      },
    },
  });
}
