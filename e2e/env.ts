import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createClient } from "@supabase/supabase-js";
import type { Database } from "../lib/supabase/database.types";

/** Reads .env.local (Playwright does not load it) without overriding real env vars. */
function loadEnvLocal() {
  try {
    const text = readFileSync(join(__dirname, "..", ".env.local"), "utf8");
    for (const line of text.split("\n")) {
      const m = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim());
      if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2];
    }
  } catch {
    // CI provides real env vars instead.
  }
}
loadEnvLocal();

function need(name: string) {
  const v = process.env[name];
  if (!v) throw new Error(`${name} is not set. Add it to .env.local (see DEVELOPMENT.md, "Browser tests").`);
  return v;
}

export type TestUser = { email: string; password: string };

export const userA = (): TestUser => ({ email: need("E2E_A_EMAIL"), password: need("E2E_A_PASSWORD") });
export const userB = (): TestUser => ({ email: need("E2E_B_EMAIL"), password: need("E2E_B_PASSWORD") });

/** Refuse to run against anything but dedicated test accounts. */
export function assertTestAccount(user: TestUser) {
  if (!/@example\.test$/i.test(user.email)) {
    throw new Error(`E2E users must be @example.test accounts, got ${user.email}`);
  }
}

/** A Supabase client signed in as a test user. Every call goes through RLS. */
export async function signedInClient(user: TestUser) {
  assertTestAccount(user);
  const client = createClient<Database>(need("NEXT_PUBLIC_SUPABASE_URL"), need("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY"), {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data, error } = await client.auth.signInWithPassword(user);
  if (error || !data.user) throw new Error(`Could not sign in ${user.email}: ${error?.message}`);
  return { client, userId: data.user.id };
}
