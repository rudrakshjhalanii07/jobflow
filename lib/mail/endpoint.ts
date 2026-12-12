import "server-only";
import { ingestEnv } from "@/lib/env";
import { isAuthorized } from "@/lib/ingestion/webhook";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * The /api/mail/* endpoints: same bearer secret as /api/ingest, acting for the
 * owner only. Returns the admin client and owner id, or the response to send.
 */
export function mailEndpoint(request: Request) {
  const config = ingestEnv();
  if (!config.ok) {
    console.error("[mail] not configured; missing", config.missing.join(", "));
    return { response: Response.json({ error: "Mail sync is not configured on this deployment." }, { status: 503 }) } as const;
  }
  if (!isAuthorized(request.headers.get("authorization"), config.env.INGEST_WEBHOOK_SECRET)) {
    return { response: Response.json({ error: "Unauthorized" }, { status: 401, headers: { "WWW-Authenticate": "Bearer" } }) } as const;
  }
  return { db: createAdminClient(config.env.SUPABASE_SECRET_KEY), owner: config.env.JOBFLOW_OWNER_USER_ID } as const;
}

export async function readJson(request: Request): Promise<{ ok: true; body: unknown } | { ok: false; response: Response }> {
  try {
    return { ok: true, body: await request.json() };
  } catch {
    return { ok: false, response: Response.json({ error: "Body must be JSON." }, { status: 400 }) };
  }
}

export function invalid(issues: { path: PropertyKey[]; message: string }[]) {
  return Response.json({ error: "Invalid request.", issues: issues.map((i) => ({ path: i.path.join("."), message: i.message })) }, { status: 400 });
}
