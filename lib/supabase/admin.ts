import "server-only";
import { createClient } from "@supabase/supabase-js";
import { publicEnv } from "@/lib/env";
import type { Database } from "./database.types";

/**
 * A Supabase client with the project's secret key. It bypasses Row Level
 * Security, so it is used only by background ingestion, which passes the
 * owner's user id explicitly to every query (lib/ingestion/ingest.ts).
 * Never import this from a page, a component or a Server Action that acts
 * for the signed-in user.
 */
export function createAdminClient(secretKey: string) {
  const { NEXT_PUBLIC_SUPABASE_URL } = publicEnv();
  return createClient<Database>(NEXT_PUBLIC_SUPABASE_URL, secretKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
}
