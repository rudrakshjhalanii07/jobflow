import { ingestEnv } from "@/lib/env";
import { runIngestBatch } from "@/lib/ingestion/run";
import { ingestRequestSchema, isAuthorized } from "@/lib/ingestion/webhook";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * POST /api/ingest: the one door for background ingestion (the scheduled
 * collector, the Gmail alert script, n8n). Authenticated with
 * `Authorization: Bearer $INGEST_WEBHOOK_SECRET`; writes for the owner only.
 *
 * Body: { trigger?, sourceType?, idempotencyKey?, jobs: NormalizedJobInput[] }
 * (lib/ingestion/webhook.ts). Answers 200 with per-run counts even when some
 * jobs fail, so callers don't retry a batch that was mostly saved.
 */
export async function POST(request: Request) {
  const config = ingestEnv();
  if (!config.ok) {
    console.error("[ingest] not configured; missing", config.missing.join(", "));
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

  const parsed = ingestRequestSchema.safeParse(body);
  if (!parsed.success) {
    return Response.json(
      {
        error: "Invalid request.",
        issues: parsed.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })),
      },
      { status: 400 },
    );
  }

  const supabase = createAdminClient(env.SUPABASE_SECRET_KEY);
  const result = await runIngestBatch(supabase, env.JOBFLOW_OWNER_USER_ID, parsed.data);
  if (result.status === "error") {
    console.error("[ingest]", result.message);
    return Response.json({ error: "Could not record the run." }, { status: 500 });
  }
  return Response.json(result);
}
