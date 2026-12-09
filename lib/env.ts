import { z } from "zod";

// Public values are inlined at build time, so they must be read with literal
// process.env.NEXT_PUBLIC_* expressions.
const publicSchema = z.object({
  NEXT_PUBLIC_SUPABASE_URL: z.url(),
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: z.string().min(20),
});

export function publicEnv() {
  const parsed = publicSchema.safeParse({
    NEXT_PUBLIC_SUPABASE_URL: process.env.NEXT_PUBLIC_SUPABASE_URL,
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
  });
  if (!parsed.success) {
    throw new Error(
      "Supabase is not configured. Copy .env.example to .env.local and set NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY.",
    );
  }
  return parsed.data;
}

// Server-only secrets for background ingestion. Never prefix with NEXT_PUBLIC_.
// Trimmed: values pasted into a dashboard or CLI prompt often carry a newline,
// which the Supabase API rejects as "Invalid API key".
const ingestSchema = z.object({
  SUPABASE_SECRET_KEY: z.string().trim().min(20),
  JOBFLOW_OWNER_USER_ID: z.string().trim().pipe(z.uuid()),
  INGEST_WEBHOOK_SECRET: z.string().trim().min(32),
});

export type IngestEnv = z.infer<typeof ingestSchema>;

/**
 * Settings for the ingest endpoint, or the names of the missing ones. The
 * endpoint answers 503 until all three are set, so a half-configured deploy
 * fails closed.
 */
export function ingestEnv(): { ok: true; env: IngestEnv } | { ok: false; missing: string[] } {
  const parsed = ingestSchema.safeParse({
    SUPABASE_SECRET_KEY: process.env.SUPABASE_SECRET_KEY,
    JOBFLOW_OWNER_USER_ID: process.env.JOBFLOW_OWNER_USER_ID,
    INGEST_WEBHOOK_SECRET: process.env.INGEST_WEBHOOK_SECRET,
  });
  if (parsed.success) return { ok: true, env: parsed.data };
  return { ok: false, missing: [...new Set(parsed.error.issues.map((i) => String(i.path[0])))] };
}

/** Emails allowed to create an account. Empty means sign-up is closed. */
export function allowedSignupEmails(): string[] {
  return (process.env.JOBFLOW_ALLOWED_EMAILS ?? "")
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
}
