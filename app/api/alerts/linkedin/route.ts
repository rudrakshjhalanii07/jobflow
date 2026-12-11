import { z } from "zod";
import { processLinkedInAlerts } from "@/lib/alerts/process";
import { ingestEnv } from "@/lib/env";
import { isAuthorized } from "@/lib/ingestion/webhook";
import { createAdminClient } from "@/lib/supabase/admin";

/** Each job goes through matching and ingestion; a full batch takes a while. */
export const maxDuration = 120;

/** Most emails in one call; the Apps Script sends them in batches. */
const MAX_EMAILS = 20;

const bodySchema = z.object({
  /** Parse and screen, store nothing: the script's preview. */
  dryRun: z.boolean().default(false),
  emails: z
    .array(
      z.object({
        id: z.string().trim().min(1).max(100).regex(/^[A-Za-z0-9_-]+$/, "Use the Gmail message id"),
        from: z.string().trim().min(1).max(320),
        subject: z.string().max(1_000).default(""),
        date: z.string().max(64).default(""),
        text: z.string().max(1_000_000).optional(),
        html: z.string().max(3_000_000).optional(),
      }),
    )
    .min(1, "Send at least one email")
    .max(MAX_EMAILS, `Send at most ${MAX_EMAILS} emails per call`),
});

/**
 * POST /api/alerts/linkedin: LinkedIn job-alert emails forwarded from the
 * owner's Gmail by the Apps Script in integrations/gmail-linkedin-alerts.
 * Same bearer secret as /api/ingest; writes for the owner only. JobFlow
 * reads only what is in the email and never fetches LinkedIn.
 *
 * Body: { dryRun?, emails: [{ id, from, subject, date, text?, html? }] }.
 * Answers 200 with a report per email (jobs found, how each was screened,
 * what was stored), so the script can label the emails as sent.
 */
export async function POST(request: Request) {
  const config = ingestEnv();
  if (!config.ok) {
    console.error("[alerts] not configured; missing", config.missing.join(", "));
    return Response.json({ error: "Ingestion is not configured on this deployment." }, { status: 503 });
  }
  const { env } = config;
  if (!isAuthorized(request.headers.get("authorization"), env.INGEST_WEBHOOK_SECRET)) {
    return Response.json({ error: "Unauthorized" }, { status: 401, headers: { "WWW-Authenticate": "Bearer" } });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Body must be JSON." }, { status: 400 });
  }
  const parsed = bodySchema.safeParse(body);
  if (!parsed.success) {
    return Response.json(
      { error: "Invalid request.", issues: parsed.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })) },
      { status: 400 },
    );
  }

  try {
    const db = createAdminClient(env.SUPABASE_SECRET_KEY);
    const report = await processLinkedInAlerts(db, env.JOBFLOW_OWNER_USER_ID, parsed.data.emails, { dryRun: parsed.data.dryRun });
    return Response.json(report);
  } catch (e) {
    console.error("[alerts]", e instanceof Error ? e.message : e);
    return Response.json({ error: "Could not process the alerts." }, { status: 500 });
  }
}
