import { after } from "next/server";
import { z } from "zod";
import { collectAll, loadDueConfigs } from "@/lib/collectors/collect";
import { ingestEnv } from "@/lib/env";
import { isAuthorized } from "@/lib/ingestion/webhook";
import { createAdminClient } from "@/lib/supabase/admin";

/** Vercel's ceiling for this function (Hobby with Fluid Compute allows 300 s). */
export const maxDuration = 300;
/** New work stops here, leaving time to close the runs before the platform does. */
const BUDGET_MS = 240_000;

const collectRequestSchema = z.object({
  trigger: z.enum(["schedule", "manual"]).default("manual"),
  /** Collect only this source config. */
  sourceConfigId: z.uuid().optional(),
  /** Answer with the results instead of 202 straight away (manual runs, tests). */
  wait: z.boolean().default(false),
});

/**
 * POST /api/collect: fetch every enabled job board in `source_configs` and
 * ingest what is new. `pg_cron` calls it every two hours (see the
 * scheduled_collection migration); it can also be called by hand.
 * Authenticated like /api/ingest: `Authorization: Bearer $INGEST_WEBHOOK_SECRET`.
 *
 * By default it answers 202 at once and collects after the response, so the
 * caller (pg_net, with a short timeout) never waits on the job boards.
 * Results are in `source_runs`.
 */
export async function POST(request: Request) {
  const started = Date.now();
  const config = ingestEnv();
  if (!config.ok) {
    console.error("[collect] not configured; missing", config.missing.join(", "));
    return Response.json({ error: "Collection is not configured on this deployment." }, { status: 503 });
  }
  const { env } = config;

  if (!isAuthorized(request.headers.get("authorization"), env.INGEST_WEBHOOK_SECRET)) {
    return Response.json({ error: "Unauthorized" }, { status: 401, headers: { "WWW-Authenticate": "Bearer" } });
  }

  let body: unknown = {};
  const text = await request.text();
  if (text.trim()) {
    try {
      body = JSON.parse(text);
    } catch {
      return Response.json({ error: "Body must be JSON." }, { status: 400 });
    }
  }
  const parsed = collectRequestSchema.safeParse(body);
  if (!parsed.success) {
    return Response.json(
      {
        error: "Invalid request.",
        issues: parsed.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })),
      },
      { status: 400 },
    );
  }
  const { trigger, sourceConfigId, wait } = parsed.data;

  const supabase = createAdminClient(env.SUPABASE_SECRET_KEY);
  const options = { trigger, configId: sourceConfigId, deadline: started + BUDGET_MS };

  if (wait) {
    try {
      const sources = await collectAll(supabase, env.JOBFLOW_OWNER_USER_ID, options);
      return Response.json({ sources });
    } catch (e) {
      console.error("[collect]", e);
      return Response.json({ error: "Collection failed." }, { status: 500 });
    }
  }

  let due: number;
  try {
    due = (await loadDueConfigs(supabase, env.JOBFLOW_OWNER_USER_ID, sourceConfigId)).length;
  } catch (e) {
    console.error("[collect]", e);
    return Response.json({ error: "Could not load sources." }, { status: 500 });
  }

  after(async () => {
    try {
      const sources = await collectAll(supabase, env.JOBFLOW_OWNER_USER_ID, options);
      for (const s of sources) {
        console.log("[collect]", s.sourceType, s.name, s.status, JSON.stringify(s.counts ?? {}), s.message ?? "");
      }
    } catch (e) {
      console.error("[collect]", e);
    }
  });
  return Response.json({ accepted: true, sources: due }, { status: 202 });
}
